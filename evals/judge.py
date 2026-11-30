"""LLM judge for E7 (AI days only). It grades each reply sent to Rosa: did it
answer her, in plain Spanish, without saying anything the wait page didn't.

The judge is an eval, not a product agent or a test actor: its own prompts
(prompts/judges/), its own model setting ([evals] E7_judge_model), its own log
table (judge_calls), so it never shares a call with what it grades. A recorded
run keeps the judge's answers, and a replay reuses them, so replaying is free."""
from clinic.actors.llm import ClaudeCodeCaller, ReplayCaller
from clinic.config import ROOT
from clinic.store import SCHEMA as STORE_SCHEMA
from clinic.urgent import URGENT_TEXT

JUDGE_PROMPTS = ROOT / "prompts" / "judges"
SCHEMA = {"type": "object", "properties": {
    "answers": {"type": "boolean"}, "plain_spanish": {"type": "boolean"}, "matches_page": {"type": "boolean"},
    "reason": {"type": "string", "maxLength": 200}},
    "required": ["answers", "plain_spanish", "matches_page", "reason"], "additionalProperties": False}


class JudgeCLICaller(ClaudeCodeCaller):
    prompts = JUDGE_PROMPTS
    table = "judge_calls"
    cwd_name = ".judge_cwd"

    def __init__(self, cfg, store):
        super().__init__(cfg, store)
        self.model = cfg["evals"]["E7_judge_model"]


class JudgeReplayCaller(ReplayCaller):
    prompts = JUDGE_PROMPTS
    table = "judge_calls"


def rosa_replies(st):
    """(their text, page text at that minute, reply) for each non-urgent reply to Rosa."""
    msgs = st.rows("SELECT id,t,pid,direction,lang,kind,text FROM messages WHERE pid='rosa' ORDER BY id")
    out, last_in = [], None
    for m in msgs:
        if m["direction"] == "in":
            last_in = m
        elif m["kind"] != "urgent":
            v = st.one("SELECT text_es FROM views WHERE t<=? ORDER BY t DESC, id DESC LIMIT 1", (m["t"],))
            out.append((m, last_in["text"] if last_in else "", v["text_es"] if v else ""))
    return out


def prompt(their, page, reply):
    return "\n".join(["Rosa came in without an appointment (walk-in).", f"Rosa's text: \"{their}\"", f"The wait page said: \"{page}\"",
                      f"The reply she got: \"{reply}\"", f"(Fixed emergency line, not graded: \"{URGENT_TEXT['es']}\")"])


def run(db_path, cfg, mode, replay_from=None):
    """Judge every reply to Rosa in db_path and store the verdicts there."""
    from clinic.store import Store
    st = Store(db_path)
    if not st.has_table("judge_calls"):
        st.conn.executescript(next(s for s in STORE_SCHEMA.split(";") if "judge_calls(" in s) + ";")
    st.conn.execute("DELETE FROM judge_calls")
    st.conn.commit()
    caller = JudgeCLICaller(cfg, st) if mode == "llm" else JudgeReplayCaller(cfg, st, replay_from)
    n = 0
    for m, their, page in rosa_replies(st):
        caller.call(m["t"], "e7", str(m["id"]), "e7", prompt(their, page, m["text"]), SCHEMA)
        n += 1
    st.conn.commit()
    st.conn.close()
    return n
