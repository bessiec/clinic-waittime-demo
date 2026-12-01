"""Rule-based data-quality flags for the staff console (Milestone 3, plain
code). They read only what the front desk recorded and never change anything:
flags only (SPEC: the data-quality agent "acts alone (flags only)"). The LLM
data-quality agent adds its own flags beside these (clinic/agents/data_quality.py).
missing_checkins() is the one check the guardrail layer acts on: enough people who
tapped "I'm here" without being checked in, and the page says "please call"."""
from .clock import fmt_12h as fmt   # staff-facing text: 12-hour times like the rest of the console
from .estimator import active_waiting


def missing_checkins(store, t, cfg):
    """People who tapped "I'm here" but whom the desk has no record of at all, after the
    grace period and while the tap still counts. Plain code; reads only the store.
    Returns [(pid, tap_t)] oldest first."""
    ic = cfg["im_here"]
    state = store.recorded_state(t)
    return sorted(((pid, tt) for pid, tt in store.taps(t).items()
                   if t - ic["counts_for_minutes"] < tt <= t - ic["grace_minutes"] and pid not in state.patients),
                  key=lambda x: x[1])


def scan(store, book, t, cfg):
    """Returns a list of {kind, pid, t, text}. pid is None for clinic-wide flags."""
    fc, gc = cfg["flags"], cfg["guardrails"]
    state = store.recorded_state(t)
    out = []

    def flag(kind, pid, when, text):
        out.append({"kind": kind, "pid": pid, "t": when, "text": text})

    if state.last_event_t is not None:
        age = t - state.last_event_t
        if age >= fc["no_update_minutes"]:
            flag("no_update", None, state.last_event_t, f"No front-desk update for {age} min.")
        elif age > gc["stale_minutes"]:
            flag("stale", None, state.last_event_t,
                 f"No front-desk update for {age} min; the patient page is saying \"call the clinic\".")
    for pid, r in state.patients.items():
        if r.roomed is not None and (r.checkin is None or r.roomed < r.checkin):
            flag("roomed_before_checkin", pid, r.roomed, f"Marked roomed at {fmt(r.roomed)} before any check-in.")
        if r.checked_out is not None and r.roomed is None and not r.left:
            flag("checkout_not_roomed", pid, r.checked_out, f"Checked out at {fmt(r.checked_out)} but never marked roomed.")
        if r.checked_out is not None and r.roomed is not None and r.roomed > r.checked_out:
            flag("out_of_order", pid, r.roomed, f"Marked roomed at {fmt(r.roomed)} after being checked out at {fmt(r.checked_out)}.")
        if r.checkin_count > 1:
            flag("duplicate_checkin", pid, r.checkin, f"Checked in {r.checkin_count} times.")
        if r.roomed is not None and r.checked_out is None and t - r.roomed >= fc["in_room_minutes"]:
            flag("in_room_long", pid, r.roomed, f"In a room since {fmt(r.roomed)} ({t - r.roomed} min) with no checkout recorded.")
    missing = missing_checkins(store, t, cfg)
    for pid, tt in missing:
        flag("not_checked_in", pid, tt, f"Tapped \"I'm here\" at {fmt(tt)} but isn't checked in.")
    if len(missing) >= cfg["im_here"]["decline_at"]:
        flag("missing_checkins", None, missing[0][1],
             f"{len(missing)} people say they're here but aren't checked in; "
             "the patient page is saying \"call the clinic\".")
    _, excluded = active_waiting(state, book, store.overrides(t), t, cfg)
    for e in excluded:
        flag("passed_over", e.pid, e.checkin,
             f"Checked in at {fmt(e.checkin)} but people who came later were roomed first; "
             "left out of the estimate (maybe left, or never marked roomed).")
    return out
