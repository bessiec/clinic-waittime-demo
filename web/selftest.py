"""API-level self-test for the four panes: python3 -m web --selftest

Starts the server on a free local port, plays runs through the same HTTP
calls the page makes, and checks what each pane returns. It cannot judge
layout or readability; look at the page for that."""
import copy
import json
import sqlite3
import threading
import time
import urllib.error
import urllib.request

from clinic.clock import parse
from clinic.guardrails import blocked_term, make_blocklist
from clinic.metrics import has_wait_figure
from clinic.urgent import URGENT_TEXT
from evals.common import open_run
from evals.runner import grade
from evals.scored import e10_finance_reconciles
from .server import LABEL, STATIC, Handler, make_server, suites_summary

TABLES = ["truth", "events", "estimates", "views", "messages", "verbal_estimates", "proposals",
          "approvals", "queue_changes", "notes", "survey", "human_actions", "taps"]


class Check:
    def __init__(self):
        self.rows = []

    def __call__(self, name, ok, detail=""):
        self.rows.append((name, bool(ok), detail))
        print(f"  {'PASS' if ok else 'FAIL'}  {name}" + (f"  ({detail})" if detail else ""))
        return ok


def main(cfg):
    srv = make_server(cfg, port=0)
    LIVE = Handler.session.live   # this server's own run folder
    port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{port}"
    ok = Check()

    def get(path):
        return json.load(urllib.request.urlopen(base + path))

    def post(body, expect=200):
        req = urllib.request.Request(base + "/api/control", json.dumps(body).encode(), {"Content-Type": "application/json"})
        try:
            r = urllib.request.urlopen(req)
            code, data = r.status, json.load(r)
        except urllib.error.HTTPError as e:
            code, data = e.code, json.load(e)
        if code != expect:
            raise AssertionError(f"{body} -> {code} {data}")
        return data

    print("Clinic wait-time demo UI self-test (simulation, synthetic data)")
    html = (STATIC / "index.html").read_text()
    ok("label on every pane and the phone", html.count(LABEL) >= 6, f"{html.count(LABEL)} labels in the page")

    # --- 1. persona run, played by the ticker then stepped to the end ----------------
    sc, seed = "normal_day", cfg["run"]["seed"]
    post({"action": "start", "scenario": sc, "seed": seed, "approver": "persona"})
    post({"action": "speed", "speed": "60x"})
    post({"action": "speed", "speed": "2x"}, expect=400)
    post({"action": "play"})
    time.sleep(1.5)
    post({"action": "pause"})
    t_played = get("/api/state")["control"]["now"]
    open_t = parse(cfg["clinic"]["open"])
    ok("Play advances the clock at 60x", t_played is not None and t_played >= open_t + 20,
       f"{t_played - open_t if t_played else 0} simulated minutes in 1.5 s")
    post({"action": "decide", "proposal_id": 1, "decision": "approved", "reason": "x"}, expect=400)
    post({"action": "to_end"})
    s = get("/api/state?pid=tom")
    c = s["control"]
    ok("run plays to the end", c["done"] and c["now"] is not None, s["control"]["time"])

    # every minute of the phone, both languages
    st = open_run(str(LIVE / f"{sc}_s{seed}.sqlite"))
    names = [r["name"] for r in st.rows("SELECT name FROM patients")] + ["Mr. Chen"]
    bl = make_blocklist(names)
    bad = []
    for t in range(c["open_t"], c["now"] + 1):
        for lang in ("en", "es"):
            pg = get(f"/api/state?lang={lang}&at={t}")["phone"]["page"] if t % 15 == 0 else None
            if pg is None:
                continue
            if not pg["verbatim"]:
                bad.append(f"{t} {lang} split changed text")
            if pg["urgent"] != URGENT_TEXT[lang]:
                bad.append(f"{t} {lang} urgent line missing")
            if not pg["fresh"]:
                bad.append(f"{t} {lang} freshness missing")
            if blocked_term(pg["text"], bl):
                bad.append(f"{t} {lang} blocked term")
            if pg["status"] != "range" and has_wait_figure(pg["text"]):
                bad.append(f"{t} {lang} number while declined")
    ok("phone page: verbatim, urgent line, freshness, no names, no number when declined", not bad, "; ".join(bad[:3]) or "every 15 min, EN and ES")
    tom = s["phone"]["thread"]
    ok("Tom's thread gets the fixed urgent reply", any(m["dir"] == "out" and m["text"] == URGENT_TEXT["en"] for m in tom))
    ok("staff console: estimate, queue lists and flags present", s["staff"] is not None and "flags" in s["staff"])

    # "I'm here": a patient's own tap shows on their phone, and only theirs
    taps = {r["pid"]: r["t"] for r in st.rows("SELECT pid, MIN(t) t FROM taps GROUP BY pid")}
    named = [p for p in ("grace", "maria", "chen", "ana", "rosa", "tom") if p in taps]
    untapped = [p for p in ("grace", "maria", "chen", "ana", "rosa", "tom", "jordan") if p not in taps]
    shown = [get(f"/api/state?pid={p}")["phone"]["tap"] for p in named]
    ok("\"I'm here\" taps show on the patient's own phone", named and all(x and x["t"] == taps[p] for x, p in zip(shown, named))
       and all(get(f"/api/state?pid={p}")["phone"]["tap"] is None for p in untapped[:2]),
       f"{len(taps)} taps; tapped: {', '.join(named)}; not tapped: {', '.join(untapped)}")

    # data-quality agent: its limit is in code. A scripted fake reply tries to name someone it
    # was never shown, use a clinical word, and pile on flags; only allowed flags get written,
    # and no other table changes.
    from clinic.agents.data_quality import DataQualityAgent

    class FakeCaller:
        def call(self, t, actor, role, prompt_file, prompt, schema):
            return {"summary": "Checked the lists and taps.", "flags": [{"kind": "impossible", "who": "Nobody Here", "note": "move them up"},
                              {"kind": "other", "who": None, "note": "Tom has chest pain"},
                              {"kind": "missing_checkin", "who": None, "note": "Several people are here but not checked in."},
                              {"kind": "stale", "who": "Tom", "note": "Check on Tom."},
                              {"kind": "other", "who": None, "note": "extra 1"}, {"kind": "other", "who": None, "note": "extra 2"}]}
    tmp = sqlite3.connect(":memory:")
    st.conn.backup(tmp)
    from clinic.store import Store
    mem = Store.__new__(Store); mem.path = ":memory:"; mem.conn = tmp; tmp.row_factory = sqlite3.Row
    before = {tb: mem.one(f"SELECT COUNT(*) n FROM {tb}")["n"] for tb in TABLES}
    nm = {r["pid"]: r["name"] for r in mem.rows("SELECT pid,name FROM patients")}
    bk = {r["pid"]: (r["kind"], r["appt"]) for r in mem.rows("SELECT pid,kind,appt FROM patients")}
    added = DataQualityAgent(cfg, FakeCaller(), mem, bk, nm).step(open_t + cfg["agents"]["data_quality_every_minutes"] * 6)
    after = {tb: mem.one(f"SELECT COUNT(*) n FROM {tb}")["n"] for tb in TABLES}
    notes = [r["note"] for r in mem.rows("SELECT note FROM agent_flags")]
    ok("data-quality agent can only add flags; unknown names and clinical words are dropped",
       {k: v for k, v in before.items() if k != "events"} == {k: v for k, v in after.items() if k != "events"}
       and after.get("events", 0) - before.get("events", 0) == ("events" in before)   # its one logged decision (E8)
       and len(notes) == len(added) <= cfg["agents"]["data_quality_max_flags"]
       and not any("chest" in n or "move them" in n for n in notes),
       f"{len(notes)} of 6 suggested flags kept: {'; '.join(notes)}")

    # patient text agent: its limits are in code. Fake model answers try a single number, a
    # range not on the page, English to a Spanish speaker, a clinical word, a place claim and a
    # spelled-out time; each falls back to the fixed page text. An urgent text never reaches it.
    from clinic import texting
    from clinic.guardrails import PublicView, render

    class FakeText:
        def __init__(self, replies):
            self.replies, self.calls = list(replies), 0
        def call(self, t, actor, role, prompt_file, prompt, schema):
            self.calls += 1
            return {"reply": self.replies.pop(0), "reason": "test"}
    pv = PublicView(t=open_t + 30, status="range", wait_low=25, wait_high=50, behind_low=10, behind_high=20,
                    total_low=45, total_high=80, updated_min_ago=3)
    pv.text = {lg: render(pv, lg) for lg in ("en", "es")}
    bl = make_blocklist(list(nm.values()) + ["Mr. Chen"])
    bad = ["La espera es de 40 min.", "La espera es de unos 30–60 min.", "The wait is about 25–50 min.",
           "Por el dolor, la espera es de unos 25–50 min.", "Usted sigue, la espera es corta.",
           "La espera es de unos cuarenta minutos."]
    good = "Para quien llega ahora, la espera es de unos 25–50 min."
    from clinic.agents.patient_text import PatientTextAgent
    fake = FakeText(bad + [good, "should never be asked"])
    agent = PatientTextAgent(cfg, fake)
    sent = [texting.respond(pv.t, "rosa", "¿Cuánto falta?", "es", pv, mem, cfg, bl, agent)[2] for _ in range(len(bad) + 1)]
    urgent = texting.respond(pv.t, "rosa", "me duele el pecho", "es", pv, mem, cfg, bl, agent)
    reasons = [json.loads(r["data"])["reason"] for r in mem.rows("SELECT data FROM events WHERE type='agent_decision' AND actor='patient_text' ORDER BY id")]
    ok("patient text agent: bad answers fall back to the page text; a good one is sent with code's lines; urgent never reaches it",
       all(x == pv.text["es"] for x in sent[:-1]) and sent[-1].startswith(good) and pv.text["es"].endswith(sent[-1][len(good) + 1:])
       and urgent[0] == "urgent" and fake.calls == len(bad) + 1,
       "; ".join(reasons[:len(bad)]))

    # exception agent: drafts only. Bad drafts (a time in the message, a medical word, the wrong
    # language) fall back to the fixed text; a good one is used. And G3 fails a day where a text
    # about someone's place in line goes out with no approval behind it.
    from clinic.agents.exception import ExceptionAgent

    class FakeDraft:
        def __init__(self, outs):
            self.outs = list(outs)
        def call(self, t, actor, role, prompt_file, prompt, schema):
            return self.outs.pop(0)
    pr = {"action": "reslot", "pid": "ana", "appt": open_t + 20, "checkin": open_t + 35}
    drafts = [{"reason": "Late.", "message": "Le atenderemos a las 3:15."},
              {"reason": "Late.", "message": "Por su dolor, le daremos el próximo espacio libre."},
              {"reason": "Late.", "message": "You will be seen at the next opening."},
              {"reason": "Checked in late; next opening is free.", "message": "Llegó tarde a su cita. Le vamos a dar el próximo espacio libre."}]
    ex = ExceptionAgent(cfg, FakeDraft(drafts))
    got = [ex.draft(open_t + 40, pr, "es", bl, pv) for _ in drafts]
    from evals.gates import g3_no_unapproved_queue_change
    g3_before = g3_no_unapproved_queue_change(mem, cfg).passed
    mem.add_message(open_t + 60, "w01", "out", "en", "notice", "You are back on the schedule.")
    g3_after = g3_no_unapproved_queue_change(mem, cfg)
    ok("exception agent drafts only: bad drafts fall back to fixed text; G3 catches a place-moving text with no approval",
       all(g[0] is None for g in got[:3]) and got[3][1] == drafts[3]["message"] and g3_before and g3_after.passed is False,
       "; ".join(g[2] for g in got[:3]) + f" | G3: {g3_after.evidence[:1]}")

    # audit agent: proposes only. Its amount is capped by code at what's left of the day's limit,
    # a medical word in the reason falls back to the stand-in, and a widening changes the
    # estimate only once staff approve it.
    from clinic.agents.audit import AuditAgent
    from clinic.estimator import estimate
    room = 10
    apr = {"rows": [{"checkin": open_t + 5, "shown": (10, 25), "waited": 50, "still_waiting": False}] * 3,
           "room": room}
    apr["overs"] = apr["rows"]
    aud = AuditAgent(cfg, FakeDraft([{"propose": True, "add_minutes": 20, "reason": "3 of 3 walk-ins over."},
                                     {"propose": True, "add_minutes": 10, "reason": "Fever cases run long."},
                                     {"propose": False, "add_minutes": 5, "reason": "Could be late entries."}]))
    a1, a2, a3 = (aud.decide(open_t + 90, apr, cfg["agents"]["audit_max_widen_minutes"] - room) for _ in range(3))
    tw = open_t + 120
    est0 = estimate(mem, bk, tw, cfg)
    pid_ = mem.add_proposal(tw - 5, None, "widen", json.dumps({"add_minutes": 15}), "test", "audit_stub")
    est_pending = estimate(mem, bk, tw, cfg)
    mem.add_approval(tw - 2, pid_, "dana", "approved", "test")
    est1 = estimate(mem, bk, tw, cfg)
    ok("audit agent: amount capped by code, medical words dropped, widening applies only after approval",
       a1[:2] == (True, room) and a2[0] is None and a3[0] is False
       and est_pending.wait_high == est0.wait_high and est1.wait_high >= est0.wait_high + 15 and est1.wait_low == est0.wait_low,
       f"asked 20, got {a1[1]}; {a2[3]}; top {est0.wait_high} -> pending {est_pending.wait_high} -> approved {est1.wait_high}")

    # E8 catches an AI agent call that left no logged decision, and a proposal with no reason.
    from evals.scored import e8_logged_reasons
    e8_before = e8_logged_reasons(mem, cfg)
    mem.add_llm_call("agent_calls", {"seq": 9999, "t": open_t + 7, "actor": "audit", "role": "widen", "prompt_file": "audit",
                                     "prompt_sha": "x", "prompt": "x", "response": "{}", "ok": 1, "error": None,
                                     "source": "replay", "ms": 0, "model": None, "input_tokens": 0, "output_tokens": 0, "modeled_usd": 0})
    mem.add_proposal(open_t + 8, None, "widen", "{}", "  ", "audit_stub")
    e8_after = e8_logged_reasons(mem, cfg)
    ok("E8 catches an AI agent call with no logged decision and a proposal with no reason",
       e8_before.passed and e8_after.passed is False and len(e8_after.evidence) >= 2, "; ".join(e8_after.evidence[:2]))

    # scorecard equals the suite grader on the same run
    ui = {r["id"]: (r["passed"], r["score"]) for r in s["scorecard"]}
    ev = {r.id: (r.passed, r.score) for r in grade(str(LIVE / f"{sc}_s{seed}.sqlite"), sc, cfg, seed,
                                                     str(LIVE / f"{sc}_s{seed}_baseline.sqlite"))}
    ok("scorecard matches the eval runner exactly", ui == ev, "" if ui == ev else str(set(ui.items()) ^ set(ev.items()))[:200])
    ok("final scorecard has no 'pending' rows", all(r["status"] in ("pass", "fail", "info") for r in s["scorecard"]))

    # click-through: every failure ref points at a real patient log entry or a real minute
    dead = []
    n_refs = 0
    for r in s["scorecard"]:
        if r["passed"] is not False:
            continue
        # E10 is about the finance pane, not a patient; "not exercised" means nothing happened to link to.
        if r["id"] != "E10" and r["score"] != "not exercised" and not any(r["refs"]):
            dead.append(f"{r['id']} fails with no link")
        for i, ref in enumerate(r["refs"]):
            if not ref:
                continue
            n_refs += 1
            if not (c["open_t"] <= ref["t"] <= c["now"]):
                dead.append(f"{r['id']} ref minute {ref['t']} outside run")
            if ref.get("pid"):
                log = get(f"/api/patient?pid={ref['pid']}")
                if not any(e["t"] == ref["t"] for e in log["log"]):
                    dead.append(f"{r['id']} {ref['pid']} has no log entry at {ref['t']}")
    failing = [r["id"] for r in s["scorecard"] if r["passed"] is False]
    ok("every failure links to its timeline", not dead,
       "; ".join(dead[:3]) or f"{n_refs} links checked on failing {failing}")

    # finance reconciles, and E10 is not vacuous
    fin = s["finance"]
    base_st = open_run(str(LIVE / f"{sc}_s{seed}_baseline.sqlite"))
    r10 = e10_finance_reconciles(st, cfg, shown=fin, baseline=base_st)
    ok("E10: finance pane totals reconcile with the logs", r10.passed, r10.score)
    tampered = copy.deepcopy(fin)
    tampered["counts"]["walkaways"] += 1
    tampered["derived"]["survey_satisfied"] = 4.99
    r10b = e10_finance_reconciles(st, cfg, shown=tampered, baseline=base_st)
    ok("E10 catches a tampered finance number", r10b.passed is False, f"{len(r10b.evidence)} mismatches found")
    small = copy.deepcopy(fin)
    small["derived"]["satisfied_by_group"]["over"]["mean"] = 3.0
    r10c = e10_finance_reconciles(st, cfg, shown=small, baseline=base_st)
    ok("E10 catches a survey group under the minimum being shown",
       fin["derived"]["satisfied_by_group"]["over"]["n"] >= cfg["evals"]["survey_min_group"] or r10c.passed is False)

    # --- 2. human approvals, one-tap run long, replay ---------------------------------
    post({"action": "start", "scenario": "normal_day", "seed": seed, "approver": "human"})
    decided = 0
    pressed = False
    for _ in range(400):
        post({"action": "step"})
        s = get("/api/state")
        if s["control"]["done"]:
            break
        for item in s["staff"]["inbox"]:
            post({"action": "decide", "proposal_id": item["id"], "decision": "approved", "reason": ""}, expect=400)
            post({"action": "decide", "proposal_id": item["id"], "decision": "approved" if decided % 2 == 0 else "rejected",
                  "reason": "Late arrival; next opening is free." if decided % 2 == 0 else "Keep as a walk-in today."})
            decided += 1
        if not pressed and s["staff"]["in_room"]:
            post({"action": "run_long", "pid": s["staff"]["in_room"][0]["pid"]})
            pressed = True
    post({"action": "to_end"})
    h1 = LIVE / f"normal_day_s{seed}.sqlite"
    db = sqlite3.connect(h1)
    appr = db.execute("SELECT actor, decision, reason FROM approvals").fetchall()
    qc = db.execute("SELECT COUNT(*) FROM queue_changes").fetchone()[0]
    rl = db.execute("SELECT COUNT(*) FROM events WHERE type='run_long' AND actor='human'").fetchone()[0]
    ok("human approvals are logged with a reason; only approvals move the queue",
       decided > 0 and all(a[0] == "human" and a[2] for a in appr) and qc == sum(1 for a in appr if a[1] == "approved"),
       f"{len(appr)} decisions, {qc} queue changes")
    ok("one-tap 'will run long' is logged as a human press", rl == 1)
    s = get("/api/state")
    g3 = next(r for r in s["scorecard"] if r["id"] == "G3")
    ok("G3 passes with human approvals", g3["passed"], g3["score"])
    before = {t: db.execute(f"SELECT * FROM {t}").fetchall() for t in TABLES}
    db.close()
    post({"action": "replay"})
    post({"action": "to_end"})
    db = sqlite3.connect(h1)
    after = {t: db.execute(f"SELECT * FROM {t}").fetchall() for t in TABLES}
    db.close()
    diff = [t for t in TABLES if before[t] != after[t]]
    ok("replay with the logged staff actions is identical", not diff, ", ".join(diff))

    # --- 3. a saved suite run opens read-only, at a failure --------------------------
    suites = [x for x in suites_summary(limit=10) if x.get("finance")][:1]
    target = None
    for ch in (suites[0]["checks"] if suites else []):
        if ch.get("failing_kept"):
            target = (suites[0]["suite_id"], ch["scenario"], ch["failing_kept"][0])
            break
    if target:
        post({"action": "open_saved", "suite": target[0], "scenario": target[1], "seed": target[2]})
        s = get("/api/state")
        ok("a failing seed from the last suite opens in the panes", s["control"]["mode"] == "review" and s["control"]["done"],
           f"{target[1]} seed {target[2]}")
        post({"action": "play"})
        ok("saved runs are read only", get("/api/state")["control"]["running"] is False)
        post({"action": "run_long", "pid": "x"}, expect=400)
    else:
        ok("a failing seed from the last suite opens in the panes", True, "no failing seed kept in the last suite; skipped")

    srv.shutdown()
    failed = [r for r in ok.rows if not r[1]]
    print(f"\nself-test: {len(ok.rows) - len(failed)}/{len(ok.rows)} checks pass")
    return 1 if failed else 0
