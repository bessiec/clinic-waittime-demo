"""Data-quality agent (SPEC: "flag stale or impossible entries"; acts alone, flags
only). Every few minutes it reads what the desk recorded plus the "I'm here" taps,
the same things the staff console shows, never the truth table, and may add up to
a few flags with a one-line note for the desk.

Its limit is enforced here, not in its prompt: the only thing it can write is a
row in agent_flags. A flag naming someone who isn't in the records, or a note with
a clinical word, is dropped. The page's "please call" decision does not read these
flags; it comes from the plain-code check in clinic/flags.py."""
from ..actors.llm_frontdesk import hm
from ..clock import parse
from ..estimator import active_waiting
from .. import flags as rules
from ..guardrails import CLINICAL_TERMS

KINDS = ["missing_checkin", "stale", "impossible", "stuck", "other"]
SCHEMA = {"type": "object", "properties": {"flags": {"type": "array", "items": {
    "type": "object", "properties": {
        "kind": {"type": "string", "enum": KINDS},
        "who": {"type": ["string", "null"], "maxLength": 40},
        "note": {"type": "string", "maxLength": 160}},
    "required": ["kind", "who", "note"], "additionalProperties": False}},
    "summary": {"type": "string", "maxLength": 160}},
    "required": ["flags", "summary"], "additionalProperties": False}


class DataQualityAgent:
    name = "data_quality"

    def __init__(self, cfg, caller, store, book, names):
        self.cfg, self.caller, self.store, self.book, self.names = cfg, caller, store, book, names
        self.open_t = parse(cfg["clinic"]["open"])
        self.every = cfg["agents"]["data_quality_every_minutes"]
        self.by_name = {}
        for pid, n in names.items():
            self.by_name.setdefault(n.lower(), pid)

    def _prompt(self, t):
        st, cfg = self.store, self.cfg
        state = st.recorded_state(t)
        waiting, _ = active_waiting(state, self.book, st.overrides(t), t, cfg)
        nm = lambda pid: self.names.get(pid, pid)
        age = None if state.last_event_t is None else t - state.last_event_t
        lines = [f"Time: {hm(t)}. Clinic open until {hm(parse(self.cfg['clinic']['close']))}.",
                 f"Providers on duty (as recorded): {state.providers}.",
                 "Last front-desk entry: " + ("none yet" if age is None else f"{age} min ago") + "."]
        lines.append("Waiting, as recorded (checked in, not yet roomed): " + (
            "; ".join(f"{nm(e.pid)} since {hm(e.checkin)}" for e in waiting) or "nobody") + ".")
        rooms = [(pid, r) for pid, r in state.patients.items() if r.roomed is not None and r.checked_out is None]
        lines.append("In a room, as recorded: " + (
            "; ".join(f"{nm(pid)} since {hm(r.roomed)}" for pid, r in rooms) or "nobody") + ".")
        odd = []
        for pid, r in state.patients.items():
            if r.checkin_count > 1:
                odd.append(f"{nm(pid)} checked in {r.checkin_count} times")
            if r.roomed is not None and (r.checkin is None or r.roomed < r.checkin):
                odd.append(f"{nm(pid)} marked roomed at {hm(r.roomed)} with no earlier check-in")
            if r.checked_out is not None and r.roomed is None and not r.left:
                odd.append(f"{nm(pid)} checked out at {hm(r.checked_out)} without being roomed")
        if odd:
            lines.append("Other entries: " + "; ".join(odd) + ".")
        recorded = set(state.patients)
        taps = st.taps(t)
        lines.append("Tapped \"I'm here\" on the wait page but not on the desk's list: " + (
            "; ".join(f"{nm(pid)} at {hm(tt)}" for pid, tt in sorted(taps.items(), key=lambda x: x[1])
                      if pid not in recorded and tt > t - cfg["im_here"]["counts_for_minutes"]) or "nobody") + ".")
        lines.append(f"Not everyone taps \"I'm here\", and the desk often enters a check-in a few minutes late.")
        lines.append(f"Add at most {cfg['agents']['data_quality_max_flags']} flags, only for things the desk should "
                     "fix or check now. An empty list is a fine answer. In \"summary\", say in one line what you "
                     "looked at and why you flagged what you did, or why nothing.")
        return "\n".join(lines)

    def step(self, t):
        if self.caller is None or t <= self.open_t or (t - self.open_t) % self.every:
            return []
        out = self.caller.call(t, self.name, "look", self.name, self._prompt(t), SCHEMA)
        if out is None:     # the plain-code flags still run; nothing to fall back to
            self.store.add_event(t, "agent_decision", None, self.name, {"flags": 0, "reason": "agent call failed"})
            return []
        recorded = set(self.store.recorded_state(t).patients) | set(self.store.taps(t))
        added = []
        for f in out["flags"][: self.cfg["agents"]["data_quality_max_flags"]]:
            note = f["note"].strip()
            low = note.lower()
            if not note or any(w in low for w in CLINICAL_TERMS):
                continue                      # no clinical words, even staff-side
            pid = None
            if f["who"]:
                pid = self.by_name.get(f["who"].strip().lower())
                if pid is None or pid not in recorded:
                    continue                  # can't flag someone it was never shown
            self.store.add_agent_flag(t, self.name, f["kind"], pid, note)
            added.append(f)
        # E8: every look is a decision with a one-line reason, even when it flags nothing.
        self.store.add_event(t, "agent_decision", None, self.name,
                             {"flags": len(added), "reason": out["summary"].strip()})
        return added
