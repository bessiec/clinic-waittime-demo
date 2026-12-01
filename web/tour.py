"""The guided path ("Watch a day play out"): about seven stops in one finished day.

Each stop's minute is found by a plain rule over the run's own logs, so the path
still works after a re-recording or on another day. A stop whose moment never
happened that day is left out. Captions are at most two sentences and name the
actor who caused the moment."""
import json

from clinic.clock import fmt_12h


def stops(store, cfg):
    st = store
    names = {r["pid"]: r["name"] for r in st.rows("SELECT pid,name FROM patients")}
    run = st.one("SELECT * FROM runs")
    desk = (run["frontdesk"] if "frontdesk" in run.keys() else None) or "the front desk"
    desk = desk.capitalize()
    open_t, close_t = run["open_t"], run["close_t"]
    out = []

    def add(key, t, title, body, actor, kind, pid=None, focus="phone"):
        out.append({"key": key, "t": t, "time": fmt_12h(t), "title": title, "body": body,
                    "actor": actor, "kind": kind, "pid": pid, "focus": focus})

    # 1. a normal minute: a fresh, ordinary range
    wide = cfg["guardrails"]["very_busy_width_minutes"]
    q = ("SELECT t,wait_low,wait_high FROM views WHERE status='range' AND t>=? AND wait_high-wait_low<=? "
         "AND updated_min_ago<=5 ORDER BY t LIMIT 1")
    v = st.one(q, (open_t + 15, 30)) or st.one(q, (open_t + 15, wide))   # a calm range if the day has one
    if v:
        rng = f"under {v['wait_high']} min" if v["wait_low"] == 0 else f"about {v['wait_low']}–{v['wait_high']} min"
        add("normal", v["t"], "A normal minute",
            f"The page says “{rng}”, worked out by plain code from what {desk} entered. "
            "It’s a range because one number would be wrong most of the time.", f"{desk} · simulated receptionist", "sim")

    # 2. the desk's data goes stale -> "please call"
    q = "SELECT t,reason FROM views WHERE status='declined' AND reason LIKE 'data %' AND t>=? ORDER BY t LIMIT 1"
    v = st.one(q, (open_t + 45,)) or st.one(q, (open_t + 5,))   # a real quiet stretch, not the wait for the first entries
    if v:
        add("stale", v["t"], f"{desk} falls behind",
            f"{desk} hasn’t entered anything for a while, so the page stops guessing and asks patients to call. "
            "A friendly “call us” beats a confident wrong time.", f"{desk} · simulated receptionist", "sim")

    # 3. people tapped "I'm here" but aren't on the desk's list
    v = st.one("SELECT t,reason FROM views WHERE status='declined' AND reason LIKE '%here but not checked in%' ORDER BY t LIMIT 1")
    if v:
        add("taps", v["t"], "People are here, but not on the list",
            f"Several patients tapped “I’m here” that {desk} hasn’t checked in, so the page says “please call” and the desk sees a flag. "
            "Honest note: this check is right 79% of the time against a 90% goal.", "Data-quality check · fixed rule", "rule", focus="desk")

    # 4. an urgent text -> fixed reply
    m = st.one("SELECT t,pid FROM messages WHERE kind='urgent' ORDER BY id LIMIT 1")
    if m:
        who = names.get(m["pid"], m["pid"])
        add("urgent", m["t"], f"{who} texts about chest pain",
            f"{who} gets the fixed emergency reply right away and a staff member is alerted. "
            "No AI is involved: anything safety-critical stays fixed text.", f"{who} · simulated patient", "sim", pid=m["pid"])

    # 5. Rosa asks in Spanish
    m = st.one("SELECT t FROM messages WHERE pid='rosa' AND direction='out' AND kind!='urgent' ORDER BY id LIMIT 1")
    if m:
        ai = st.one("SELECT data FROM events WHERE type='agent_decision' AND actor='patient_text' AND pid='rosa' AND t=?", (m["t"],))
        used = ai is not None and json.loads(ai["data"]).get("used")
        add("rosa", m["t"], "Rosa asks in Spanish",
            ("She gets a short, plain reply in Spanish, written by the patient-text AI helper and checked by code before it was sent."
             if used else
             "She gets the wait page’s wording in Spanish. On AI days an AI helper writes a friendlier reply, and code checks it before it goes out."),
            "Patient-text helper · AI" if used else "Rosa · simulated patient", "ai" if used else "sim", pid="rosa")

    # 6. a late patient: a suggestion the desk must approve
    p = (st.one("SELECT id,t,pid,source FROM proposals WHERE action='reslot' AND pid='ana' LIMIT 1")   # Ana's persona is built for this
         or st.one("SELECT id,t,pid,source FROM proposals WHERE action='reslot' ORDER BY id LIMIT 1"))
    if p:
        who = names.get(p["pid"], p["pid"])
        a = st.one("SELECT t,actor,decision FROM approvals WHERE proposal_id=?", (p["id"],))
        after = (f" {a['actor'].capitalize()} {a['decision']} it at {fmt_12h(a['t'])}." if a else " Nobody had decided by the end of the day.")
        add("late", p["t"], f"{who} arrives late",
            f"The desk gets a suggestion to put {who} back on the schedule, with the text {who} would get. Nothing moves until a person approves." + after,
            "Exception helper · AI" if p["source"] == "exception_agent" else "Late-arrival check · fixed rule",
            "ai" if p["source"] == "exception_agent" else "rule", pid=p["pid"], focus="desk")

    order = ["normal", "stale", "taps", "urgent", "rosa", "late"]   # the memo's story order, not clock order
    out.sort(key=lambda s: order.index(s["key"]))
    out.append({"key": "evals", "t": None, "time": "", "title": "How we know it holds",
                "body": "Every promise in this day is checked automatically on 140 simulated days. The Evals screen shows what held, what was missed, and what was decided about each miss.",
                "actor": "Automated checks", "kind": "rule", "pid": None, "focus": "evals"})
    return out
