"""Audit agent (SPEC: compare posted ranges to outcomes; propose widening, with a
one-line reason; proposes, staff approves).

Plain code (clinic/proposals.py) decides when to ask: enough recent walk-ins, as
the desk recorded them, waited well past the top of the range the page showed
them. The agent sees those walk-ins (range shown, recorded wait, no names) and
decides whether to propose widening and by how much, picking from fixed steps.
Code caps the amount at what is left of the day's limit and keeps the reason
free of medical words; when it proposes, code adds how many of the overs that
amount would have covered, so staff never rely on the model's arithmetic. A widening takes effect only after a logged staff
approval; the estimator then reads it from the store. Every decision, including
"don't propose", is logged with its reason."""
from ..clock import fmt_12h
from ..guardrails import CLINICAL_TERMS


def schema(cfg):
    return {"type": "object", "properties": {
        "propose": {"type": "boolean"},
        "add_minutes": {"type": "integer", "enum": list(cfg["agents"]["audit_steps"])},
        "reason": {"type": "string", "maxLength": 200}},
        "required": ["propose", "add_minutes", "reason"], "additionalProperties": False}


class AuditAgent:
    name = "audit"

    def __init__(self, cfg, caller):
        self.cfg, self.caller = cfg, caller

    def _prompt(self, t, pr, widened):
        ac = self.cfg["agents"]
        lines = [f"Time: {fmt_12h(t)}. Ranges are already widened by {widened} min today (limit {ac['audit_max_widen_minutes']}).",
                 f"The most recent {len(pr['rows'])} walk-ins with a known outcome, from the front desk's records:"]
        for r in sorted(pr["rows"], key=lambda r: r["checkin"]):
            lo, hi = r["shown"]
            mark = "  <- over" if r in pr["overs"] else ""
            how = "still waiting after" if r["still_waiting"] else "waited"
            lines.append(f"  checked in {fmt_12h(r['checkin'])}: page showed {lo}–{hi} min, {how} {r['waited']} min{mark}")
        lines.append(f"\"Over\" means more than {ac['audit_over_minutes']} min past the top of the range shown. "
                     "These waits are from the desk's records, which can be entered late.")
        lines.append(f"Decide whether to propose widening the top of every range for the rest of today, and by how much "
                     f"(one of {ac['audit_steps']} min). Staff will approve or reject it.")
        return "\n".join(lines)

    def decide(self, t, pr, widened):
        """(propose, add_minutes, reason, None) if usable, else (None, None, None, why not)."""
        out = self.caller.call(t, self.name, "widen", self.name, self._prompt(t, pr, widened), schema(self.cfg))
        if out is None:
            return None, None, None, "agent call failed"
        reason = out["reason"].strip()
        if not reason or any(w in reason.lower() for w in CLINICAL_TERMS):
            return None, None, None, "reason empty or uses a medical word"
        add = min(out["add_minutes"], pr["room"])
        if out["propose"]:
            # The arithmetic staff rely on comes from code, not the model.
            ac = self.cfg["agents"]
            covered = sum(1 for r in pr["overs"] if r["waited"] <= r["shown"][1] + add + ac["audit_over_minutes"])
            reason += f" (Checked by code: +{add} min would have brought {covered} of {len(pr['overs'])} overs back within {ac['audit_over_minutes']} min of the top.)"
        return out["propose"], add, reason, None
