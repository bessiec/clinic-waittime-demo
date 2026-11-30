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
