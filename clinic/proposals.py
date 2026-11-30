"""When the exception agent is needed, decided in plain code. It reads the
store, notices a scheduled patient who checked in late, and files a proposal
with a fixed reason and a fixed message for the patient. On AI or replayed days
the exception agent (clinic/agents/exception.py) drafts the reason and message
instead. Nothing here touches the queue or sends anything; only an approval does."""
from .clock import fmt

# Sent only after staff approve (plus the fixed urgent-care line, added by code).
RESLOT_MESSAGE = {
    "en": "You checked in after your appointment time. The front desk will see you at the next opening.",
    "es": "Usted llegó después de la hora de su cita. Le vamos a dar el próximo espacio libre.",
}


def scan(t, state, book, cfg, already: set):
    out = []
    grace = cfg["clinic"]["late_grace_minutes"]
    for pid, (kind, appt) in book.items():
        if kind != "scheduled" or pid in already:
            continue
        r = state.patients.get(pid)
        if r is None or r.checkin is None or r.roomed is not None or r.checked_out is not None:
            continue
        late = r.checkin - appt
        if late > grace:
            out.append({
                "pid": pid, "action": "reslot",
                "detail": {"effective_appt": t},
                "reason": f"Checked in {late} min after the {fmt(appt)} appointment; now waiting as a walk-in. Propose re-slotting as scheduled at the next opening.",
                "message": dict(RESLOT_MESSAGE), "appt": appt, "checkin": r.checkin,
            })
    return out


def audit_signal(t, store, book, cfg):
    """The audit's facts, from what the desk recorded and what the page showed: the
    most recent walk-ins by check-in, each with the range the page showed at their
    recorded check-in and their recorded wait. Someone still waiting counts once they
    are already past the top of their range (their wait can only grow); otherwise
    only walk-ins recorded as roomed count. Returns (rows, overs)."""
    ac = cfg["agents"]
    state = store.recorded_state(t)
    cand = []
    for pid, r in state.patients.items():
        if book.get(pid, ("walkin", None))[0] != "walkin" or r.checkin is None or r.checked_out is not None and r.roomed is None:
            continue
        v = store.one("SELECT status,wait_low,wait_high FROM views WHERE t=?", (r.checkin,))
        if v is None or v["status"] != "range":
            continue
        if r.roomed is not None and r.roomed >= r.checkin:
            cand.append({"pid": pid, "checkin": r.checkin, "shown": (v["wait_low"], v["wait_high"]),
                         "waited": r.roomed - r.checkin, "still_waiting": False})
        elif r.roomed is None and t - r.checkin > v["wait_high"] + ac["audit_over_minutes"]:
            cand.append({"pid": pid, "checkin": r.checkin, "shown": (v["wait_low"], v["wait_high"]),
                         "waited": t - r.checkin, "still_waiting": True})
    rows = sorted(cand, key=lambda r: -r["checkin"])[: ac["audit_lookback"]]
    overs = [r for r in rows if r["waited"] > r["shown"][1] + ac["audit_over_minutes"]]
    return rows, overs


def audit_scan(t, store, book, cfg, last_audit_t, open_t):
    """None, or a widening proposal for the stand-in: asked when enough recent walk-ins
    waited well past the top of their range, at most once per cooldown, never past the cap."""
    ac = cfg["agents"]
    if last_audit_t is not None and t - last_audit_t < ac["audit_cooldown_minutes"]:
        return None
    room = ac["audit_max_widen_minutes"] - store.widening(t)
    if room <= 0:
        return None
    rows, overs = audit_signal(t, store, book, cfg)
    if len(overs) < ac["audit_min_over"]:
        return None
    add = min(ac["audit_default_widen_minutes"], room)
    worst = max(r["waited"] - r["shown"][1] for r in overs)
    return {"pid": None, "action": "widen", "detail": {"add_minutes": add},
            "reason": f"{len(overs)} of the last {len(rows)} walk-ins waited more than {ac['audit_over_minutes']} min past "
                      f"the top of their range (up to {worst} min past). Propose adding {add} min to the top of ranges for the rest of today.",
            "rows": rows, "overs": overs, "room": room}
