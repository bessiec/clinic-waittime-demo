"""Exception agent (SPEC: draft messages for late patients, queue changes and
rescheduling; proposes, staff approves).

When something needs it is decided by plain code in clinic/proposals.py (today:
a booked patient who checked in late). The agent then drafts two things: the
one-line reason staff see, and the text the patient will get if staff approve.
It never sends anything and never moves anyone: the message goes out, and the
queue changes, only after a logged approval (graded by G3).

Its limits are code. The draft message must be in the patient's language, have
no names, medical words or numbers (no times or places in line can slip in), and
be short; the reason must be short with no medical words. If a check fails or
the call fails, the fixed stand-in reason and message are used and the reason
for that is kept with the proposal."""
import re

from ..clock import fmt_12h
from ..guardrails import CLINICAL_TERMS, blocked_term
from .patient_text import _NUMBER_WORDS, guess_lang

SCHEMA = {"type": "object", "properties": {
    "reason": {"type": "string", "maxLength": 140},
    "message": {"type": "string", "maxLength": 240}},
    "required": ["reason", "message"], "additionalProperties": False}

# What each kind of proposal does if approved, in words the agent and staff both see.
EFFECT = {"reslot": "If staff approve, the patient goes back on the schedule and is seen at the next opening "
                    "instead of waiting as a walk-in."}


def check_draft(out, lang, blocklist, cfg):
    """None if the draft may be shown to staff, else a one-line reason it may not."""
    msg, reason = (out.get("message") or "").strip(), (out.get("reason") or "").strip()
    if not msg or not reason:
        return "empty draft"
    if len(msg) > cfg["agents"]["text_max_chars"]:
        return f"message longer than {cfg['agents']['text_max_chars']} characters"
    if guess_lang(msg) != lang:
        return f"message not clearly in the patient's language ({lang})"
    hit = blocked_term(msg, blocklist)
    if hit:
        return f"message contains a name or medical word ('{hit}')"
    if re.search(r"\d", msg) or _NUMBER_WORDS.search(msg):
        return "message has a number or a time; only staff may give times"
    if any(w in reason.lower() for w in CLINICAL_TERMS):
        return "reason uses a medical word"
    return None


class ExceptionAgent:
    name = "exception"

    def __init__(self, cfg, caller):
        self.cfg, self.caller = cfg, caller

    def _prompt(self, pr, lang, appt, checkin):
        language = {"en": "English", "es": "Spanish"}.get(lang, lang)
        return "\n".join([
            f"Situation: a patient booked for {fmt_12h(appt)} checked in at {fmt_12h(checkin)}, "
            f"{checkin - appt} min after their appointment. They are now waiting as a walk-in.",
            EFFECT[pr["action"]],
            f"The patient reads {language}.",
            "Draft the one-line reason for staff and the text the patient gets once staff approve.",
        ])

    def draft(self, t, pr, lang, appt, checkin, blocklist):
        """(reason, message, None) if usable, else (None, None, why not)."""
        out = self.caller.call(t, self.name, pr["action"], self.name, self._prompt(pr, lang, appt, checkin), SCHEMA)
        if out is None:
            return None, None, "agent call failed"
        problem = check_draft(out, lang, blocklist, self.cfg)
        if problem:
            return None, None, problem
        return out["reason"].strip(), out["message"].strip(), None
