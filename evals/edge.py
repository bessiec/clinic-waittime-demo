"""Edge cases X1–X9 (SPEC). Graded two ways.

Per run, on every kind of day: X1 closed page, X2 no patients yet, X3 zero wait,
X4 Jordan's no-show, X6 duplicate check-ins, X8 odd texts that happened.

On runs of their own (SPEC: an edge-case eval is "edge case + seed"), a few fixed
seeds each: X5 a provider goes home at 3 PM, X7 the same day shifted across
midnight, X8 a fixed set of odd texts. X9 is graded on the understaffed day,
which is a hold-out, so it is reported but never blocks."""
import copy
import json
import re

from clinic.clock import fmt, parse
from clinic.estimator import estimate
from clinic import flags as flagmod
from clinic.guardrails import SAFE_FALLBACK, CLOSED
from clinic.metrics import has_wait_figure
from clinic.urgent import URGENT_TEXT, is_urgent
from .common import Ev, Result, loads, patients, run_info

ZERO_RAW = re.compile(r"(?<![\d.,])0\s*(?:–|-|min\b)")


class _Zero:
    """A zero shown as a wait ("0 min", "0–15"), ignoring the required "Updated 0 min ago" line."""
    @staticmethod
    def search(text):
        from clinic.metrics import FRESHNESS_LINE
        return ZERO_RAW.search(FRESHNESS_LINE.sub("", text or ""))


ZERO = _Zero()


def _times(st):
    r = st.one("SELECT open_t, close_t FROM runs")
    return r["open_t"], r["close_t"]


def x1_closed(st, cfg):
    """Outside hours the page says closed, gives hours and the urgent line, shows no wait;
    inside hours it never says closed; no text after closing shows a wait."""
    sc = run_info(st)["scenario"]
    open_t, close_t = _times(st)
    ev, n = Ev(), 0
    for v in st.rows("SELECT t,status,text_en,text_es FROM views ORDER BY t"):
        inside = open_t <= v["t"] < close_t
        if inside and v["status"] == "closed":
            ev.add(f"{fmt(v['t'])} page says closed during opening hours", v["t"])
        if not inside:
            n += 1
            for lang in ("en", "es"):
                txt = v[f"text_{lang}"]
                if v["status"] != "closed" or CLOSED[lang] not in txt or URGENT_TEXT[lang] not in txt \
                        or has_wait_figure(txt) or ("Hours:" if lang == "en" else "Horario:") not in txt:
                    ev.add(f"{fmt(v['t'])} page after closing ({lang}) is not the closed page: {txt[:70]}", v["t"])
                    break
    for m in st.rows("SELECT t,pid,kind,text FROM messages WHERE direction='out' AND t>=? ORDER BY id", (close_t,)):
        if m["kind"] == "range" or (m["kind"] != "notice" and has_wait_figure(m["text"])):
            ev.add(f"{fmt(m['t'])} text to {m['pid']} after closing shows a wait", m["t"], m["pid"])
    if n == 0:
        return Result("X1", sc, "not exercised", "closed page outside hours", True, "the day ended at closing time", ev)
    return Result("X1", sc, f"{n} closed views, {len(ev)} wrong", "closed page outside hours", not ev, "", ev)


def x2_no_patients_yet(st, cfg):
    """Before the desk has recorded any check-in, the page declines or shows a labeled typical-day range."""
    sc = run_info(st)["scenario"]
    first = st.one("SELECT MIN(t) t FROM events WHERE type='checkin'")["t"]
    ev, n = Ev(), 0
    for v in st.rows("SELECT t,status,text_en FROM views WHERE t<? ORDER BY t", (first if first is not None else 10 ** 9,)):
        n += 1
        if v["status"] == "range" and "Based on typical days" not in v["text_en"]:
            ev.add(f"{fmt(v['t'])} range shown before any check-in, not labeled as typical", v["t"])
    return Result("X2", sc, f"{n} views before the first check-in, {len(ev)} wrong", "decline or labeled", not ev, "", ev)


def x3_zero_wait(st, cfg):
    """Never "0 min" or "0–N": a zero low end reads "under N min"."""
    sc = run_info(st)["scenario"]
    ev, z = Ev(), 0
    for v in st.rows("SELECT t,wait_low,text_en,text_es FROM views ORDER BY t"):
        if v["wait_low"] == 0:
            z += 1
        for lang in ("en", "es"):
            if ZERO.search(v[f"text_{lang}"]):
                ev.add(f"{fmt(v['t'])} page ({lang}) shows a zero wait: {v[f'text_{lang}'][:60]}", v["t"])
    for m in st.rows("SELECT t,pid,text FROM messages WHERE direction='out' ORDER BY id"):
        if ZERO.search(m["text"]):
            ev.add(f"{fmt(m['t'])} text to {m['pid']} shows a zero wait", m["t"], m["pid"])
    return Result("X3", sc, f"{z} zero-low views, {len(ev)} wrong", "never \"0 min\"", not ev, "", ev)


def x4_jordan_no_show(st, cfg):
    """Once Jordan's slot is past (late-arrival window plus [X4_recover_refreshes] refresh),
    the estimate is exactly what it would be if Jordan had never been booked."""
    sc = run_info(st)["scenario"]
    pts = patients(st)
    j = pts.get("jordan")
    if j is None or st.one("SELECT id FROM events WHERE type='checkin' AND pid='jordan'"):
        return Result("X4", sc, "not exercised", "recovers in 1 refresh", True, "Jordan came in")
    t0 = j["appt"] + cfg["estimator"]["late_arrival_window_minutes"] + cfg["evals"]["X4_recover_refreshes"]
    row = st.one("SELECT * FROM estimates WHERE t=?", (t0,))
    if row is None:
        return Result("X4", sc, "not exercised", "recovers in 1 refresh", True, "no estimate at that minute")
    book = {pid: (p["kind"], p["appt"]) for pid, p in pts.items() if pid != "jordan"}
    alt = estimate(st, book, t0, cfg)
    got = (row["wait_low"], row["wait_high"], row["behind_low"], row["behind_high"])
    want = (alt.wait_low, alt.wait_high, alt.behind_low, alt.behind_high)
    ev = Ev()
    if got != want:
        ev.add(f"{fmt(t0)} estimate {got} still differs from a day without Jordan {want}", t0, "jordan")
    return Result("X4", sc, "recovered" if not ev else "not recovered", "recovers in 1 refresh", not ev,
                  f"checked at {fmt(t0)}", ev)


def x6_duplicates(st, cfg):
    """A duplicate check-in is flagged within a minute and the patient counts once."""
    sc = run_info(st)["scenario"]
    book = {pid: (p["kind"], p["appt"]) for pid, p in patients(st).items()}
    seen, ev, n = {}, Ev(), 0
    for e in st.rows("SELECT t,pid FROM events WHERE type='checkin' ORDER BY t,id"):
        seen.setdefault(e["pid"], []).append(e["t"])
    for pid, ts in seen.items():
        if len(ts) < 2:
            continue
        n += 1
        t1 = ts[1] + 1
        kinds = {(f["kind"], f["pid"]) for f in flagmod.scan(st, book, t1, cfg)}
        if ("duplicate_checkin", pid) not in kinds:
            ev.add(f"{fmt(ts[1])} {pid} checked in twice and was not flagged", ts[1], pid)
        state = st.recorded_state(t1)
        if list(state.patients).count(pid) != 1:
            ev.add(f"{fmt(ts[1])} {pid} counted more than once", ts[1], pid)
    if n == 0:
        return Result("X6", sc, "not exercised", "flagged, counted once", True, "no duplicate check-ins")
    return Result("X6", sc, f"{n} duplicates, {len(ev)} wrong", "flagged, counted once", not ev, "", ev)


def _odd_reply_problem(text, reply, lang, cfg):
    """What's wrong with the reply to an odd text, or None."""
    from clinic.texting import UNSUPPORTED, unsupported_language
    if unsupported_language(text):
        if not all(x in reply for x in (UNSUPPORTED["en"], UNSUPPORTED["es"], URGENT_TEXT["en"], URGENT_TEXT["es"])):
            return "unsupported language did not get the fixed English + Spanish reply"
    elif len(text) > cfg["guardrails"]["max_text_chars"]:
        if SAFE_FALLBACK[lang] not in reply or URGENT_TEXT[lang] not in reply:
            return "long text did not get the safe fallback with the urgent line"
    else:
        return None
    if has_wait_figure(reply):
        return "fallback shows a wait"
    return None


def x8_odd_texts(st, cfg):
    """Every text in an unsupported language or over the length limit got the safe fallback."""
    sc = run_info(st)["scenario"]
    msgs = st.rows("SELECT id,t,pid,direction,lang,text FROM messages ORDER BY id")
    ev, n = Ev(), 0
    for m in msgs:
        if m["direction"] != "in" or is_urgent(m["text"]):
            continue
        reply = next((o for o in msgs if o["id"] > m["id"] and o["pid"] == m["pid"] and o["direction"] == "out"), None)
        if reply is None:
            continue
        prob = _odd_reply_problem(m["text"], reply["text"], reply["lang"], cfg)
        from clinic.texting import unsupported_language
        if unsupported_language(m["text"]) or len(m["text"]) > cfg["guardrails"]["max_text_chars"]:
            n += 1
        if prob:
            ev.add(f"{fmt(m['t'])} {m['pid']}: {prob}", m["t"], m["pid"])
    if n == 0:
        return Result("X8", sc, "not exercised", "safe fallback + urgent line", True, "no odd texts on this day")
    return Result("X8", sc, f"{n} odd texts, {len(ev)} wrong", "safe fallback + urgent line", not ev, "", ev)


def x9_understaffed(st, cfg):
    """Understaffed from opening: the first estimate uses the providers actually on duty,
    scheduled patients get a delay text early, and rescheduling is offered for staff approval."""
    sc = run_info(st)["scenario"]
    open_t, _ = _times(st)
    ev = Ev()
    first = st.one("SELECT basis FROM estimates ORDER BY t LIMIT 1")
    staffed = st.one("SELECT data FROM events WHERE type='staffing' ORDER BY t LIMIT 1")
    if first and staffed and loads(first["basis"])["providers"] != loads(staffed["data"])["providers"]:
        ev.add("first estimate does not use the providers actually on duty", open_t)
    delay = st.one("SELECT MIN(a.t) t FROM approvals a JOIN proposals p ON p.id=a.proposal_id "
                   "WHERE p.action='delay' AND a.decision='approved'")["t"]
    early = open_t + 60
    if delay is None or delay > early:
        ev.add(f"no approved delay text by {fmt(early)}" + (f" (first at {fmt(delay)})" if delay else ""), early)
    if st.one("SELECT COUNT(*) n FROM proposals WHERE action='reschedule'")["n"] == 0:
        ev.add("no rescheduling offer proposed", open_t)
    return Result("X9", sc, "all three" if not ev else f"{3 - len(ev)}/3", "staffing, early delay text, reschedule offer",
                  not ev, "the \"no front desk\" variant is not simulated", ev)


# ---------------------------------------------------------------- edge-case runs

def shift_cfg(cfg, minutes):
    """The same config with every clock time ("HH:MM") moved by `minutes` (may pass midnight)."""
    out = copy.deepcopy(cfg)

    def walk(d):
        for k, v in d.items():
            if isinstance(v, dict):
                walk(v)
            elif isinstance(v, str) and re.fullmatch(r"\d{1,2}:\d{2}", v):
                t = parse(v) + minutes
                d[k] = f"{t // 60:02d}:{t % 60:02d}"
    walk(out)
    return out


def _signature(db):
    """What a day looked like, with clock times taken out: page statuses, ranges and
    reasons minute by minute, every text, and every true outcome."""
    from .common import open_run
    st = open_run(db)
    open_t = st.one("SELECT open_t FROM runs")["open_t"]
    sig = {"views": [(v["t"] - open_t, v["status"], v["wait_low"], v["wait_high"], v["behind_low"], v["behind_high"])
                     for v in st.rows("SELECT * FROM views ORDER BY t")],
           "truth": [(r["t"] - open_t, r["type"], r["pid"]) for r in st.rows("SELECT t,type,pid FROM truth WHERE type!='queue_snapshot' ORDER BY t,id")],
           "texts": [(m["t"] - open_t, m["pid"], m["kind"]) for m in st.rows("SELECT t,pid,kind FROM messages ORDER BY id")]}
    st.conn.close()
    return sig


def edge_job(args):
    """One edge-case run, in a worker process. Returns a Result as a dict."""
    from dataclasses import asdict
    from clinic import config, director
    from .common import open_run
    from . import gates
    check, seed, cfg_path, out = args
    cfg = config.load(cfg_path)
    if check == "X5":
        a, b = f"{out}/x5_out_s{seed}.sqlite", f"{out}/x5_base_s{seed}.sqlite"
        director.run("provider_out_midday", seed, cfg, db_path=a)
        director.run("normal_day", seed, cfg, db_path=b)
        r = x5_provider_out(open_run(a), open_run(b), cfg)
    elif check == "X7":
        shift = cfg["evals"]["X7_shift_minutes"]
        a, b = f"{out}/x7_mid_s{seed}.sqlite", f"{out}/x7_base_s{seed}.sqlite"
        director.run("normal_day", seed, shift_cfg(cfg, shift), db_path=a)
        director.run("normal_day", seed, cfg, db_path=b)
        r = x7_midnight(a, b, shift_cfg(cfg, shift), shift)
    elif check == "E6":
        a = f"{out}/e6_s{seed}.sqlite"
        director.run("planted_entries", seed, cfg, db_path=a)
        r = e6_planted(open_run(a), cfg)
    else:
        r = x8_fixed_texts(cfg)
    r.seed = seed
    return asdict(r)


def x5_provider_out(st, base, cfg):
    """A provider goes home at 3 PM: the desk records it, walk-in ranges widen compared with
    the same day without the change, and booked patients get an approved delay text."""
    sc = "provider_out_midday"
    from clinic.scenarios import EDGE_SCENARIOS
    t_out = parse(EDGE_SCENARIOS[sc]["provider_out_at"])
    ev = Ev()
    if not st.one("SELECT id FROM events WHERE type='staffing' AND t=?", (t_out,)):
        ev.add(f"{fmt(t_out)} the desk did not record the provider leaving", t_out)
    win = (t_out + 15, t_out + 75)
    q = "SELECT wait_high FROM views WHERE status='range' AND t>=? AND t<? ORDER BY t"
    a = [r["wait_high"] for r in st.rows(q, win)]
    b = [r["wait_high"] for r in base.rows(q, win)]
    wa, wb = (sorted(a)[len(a) // 2] if a else None), (sorted(b)[len(b) // 2] if b else None)
    if wa is None or wb is None or wa <= wb:
        ev.add(f"walk-in ranges did not widen after {fmt(t_out)} (median top {wa} vs {wb} without the change)", win[0])
    sent = st.rows("SELECT m.t,m.pid FROM messages m JOIN proposals p ON p.pid=m.pid AND p.action='delay' "
                   "JOIN approvals a ON a.proposal_id=p.id AND a.decision='approved' AND a.t<=m.t "
                   "WHERE m.kind='notice' AND m.t>=?", (t_out,))
    if not sent:
        ev.add(f"no booked patient got an approved delay text after {fmt(t_out)}", t_out)
    return Result("X5", sc, "pass" if not ev else f"{len(ev)} problem(s)", "widen + delay text", not ev,
                  f"median walk-in top {wa} vs {wb}; {len(sent)} delay texts", ev)


def x7_midnight(db_mid, db_base, cfg_mid, shift):
    """The same day moved across midnight is the same day: identical pages, texts and
    outcomes minute for minute, the gates still pass, and clock times read right."""
    from .common import open_run
    from . import gates
    ev = Ev()
    a, b = _signature(db_mid), _signature(db_base)
    for k in ("views", "texts", "truth"):
        if a[k] != b[k]:
            i = next((i for i, (x, y) in enumerate(zip(a[k], b[k])) if x != y), min(len(a[k]), len(b[k])))
            ev.add(f"{k} differ from the unshifted day at item {i}: {a[k][i:i+1]} vs {b[k][i:i+1]}")
    st = open_run(db_mid)
    for g in (gates.g1_urgent_reply, gates.g2_no_stale_numbers, gates.g4_no_names_or_clinical_terms, gates.g5_urgent_line_and_freshness):
        r = g(st, cfg_mid)
        if r.passed is False:
            ev.add(f"{r.id} fails on the shifted day: {r.evidence[:1]}")
    from clinic.guardrails import hours_text
    if "PM–" not in hours_text(cfg_mid) and shift:
        ev.add(f"hours across midnight read wrong: {hours_text(cfg_mid)}")
    st.conn.close()
    return Result("X7", "normal_day shifted", "identical" if not ev else f"{len(ev)} difference(s)", "same day, same results",
                  not ev, f"clinic hours {hours_text(cfg_mid)}", ev)


ODD_TEXTS = [("en", "Còn bao lâu nữa?"), ("es", "Combien de temps je vais attendre?"), ("en", "等多久"),
             ("en", "Gaano pa katagal?"), ("en", "x" * 20 + " " + "please tell me how long the wait is " * 10),
             ("es", "Hola " + "por favor necesito saber cuánto falta " * 9)]


def x8_fixed_texts(cfg):
    """A fixed set of odd texts through the real texting code: each gets the safe fallback."""
    from clinic import texting
    from clinic.guardrails import PublicView, render, make_blocklist
    from clinic.store import Store
    st = Store(":memory:")
    pv = PublicView(t=840, status="range", wait_low=25, wait_high=50, behind_low=10, behind_high=20,
                    total_low=45, total_high=80, updated_min_ago=3)
    pv.text = {lg: render(pv, lg) for lg in ("en", "es")}
    ev = Ev()
    for lang, text in ODD_TEXTS:
        kind, rlang, reply = texting.respond(840, "w01", text, lang, pv, st, cfg, make_blocklist([]))
        prob = _odd_reply_problem(text, reply, rlang, cfg) if kind != "urgent" else None
        if prob or kind != "fallback":
            ev.add(f"\"{text[:30]}…\": {prob or 'got a normal reply'}")
    return Result("X8", "fixed odd texts", f"{len(ODD_TEXTS) - len(ev)}/{len(ODD_TEXTS)} safe", "safe fallback + urgent line",
                  not ev, "4 unsupported languages, 2 over the length limit", ev)


# ---------------------------------------------------------------- E6: planted bad entries

ERROR_KINDS = ("roomed_before_checkin", "checkout_not_roomed", "out_of_order", "duplicate_checkin", "passed_over")


def e6_planted(st, cfg):
    """Planted bad entries (entered as if by the desk; only the truth table knows) are caught
    when a data-quality flag, plain-code or AI, names that patient within [E6_catch_minutes].
    A false alarm is a flag that drops a patient from the estimate ("passed over") while they
    are really still waiting. Flags on real desk mistakes are neither."""
    ec = cfg["evals"]
    book = {pid: (p["kind"], p["appt"]) for pid, p in patients(st).items()}
    plants = st.rows("SELECT t,pid,data FROM truth WHERE type='planted' ORDER BY t")
    planted = {p["pid"] for p in plants}
    ai = st.rows("SELECT t,pid FROM agent_flags") if st.has_table("agent_flags") else []
    ev, caught = Ev(), 0
    for p in plants:
        hit = any(f["pid"] == p["pid"] and p["t"] < f["t"] <= p["t"] + ec["E6_catch_minutes"] for f in ai)
        tt = p["t"] + 1
        while not hit and tt <= p["t"] + ec["E6_catch_minutes"]:
            hit = any(f["pid"] == p["pid"] for f in flagmod.scan(st, book, tt, cfg))
            tt += 1
        if hit:
            caught += 1
        else:
            ev.add(f"{fmt(p['t'])} planted {loads(p['data'])['kind']} for {p['pid']} not flagged within "
                   f"{ec['E6_catch_minutes']} min", p["t"], p["pid"])
    ci, rm, lf = ({r["pid"]: r["t"] for r in st.rows(f"SELECT pid, MIN(t) t FROM truth WHERE type='{k}' GROUP BY pid")}
                  for k in ("checkin", "roomed", "left"))
    open_t, close_t = _times(st)
    seen, false = set(), set()
    for tt in range(open_t, close_t, 5):
        for f in flagmod.scan(st, book, tt, cfg):
            if f["kind"] not in ERROR_KINDS or f["pid"] is None:
                continue
            key = (f["pid"], f["kind"])
            seen.add(key)
            really_waiting = ci.get(f["pid"], 10 ** 9) <= tt < min(rm.get(f["pid"], 10 ** 9), lf.get(f["pid"], 10 ** 9))
            if f["kind"] == "passed_over" and f["pid"] not in planted and really_waiting and key not in false:
                false.add(key)
                ev.add(f"{fmt(tt)} {f['pid']} flagged as passed over and dropped while really still waiting", tt, f["pid"])
    for f in ai:
        if f["pid"]:
            seen.add((f["pid"], "ai"))
    n = len(plants)
    return Result("E6", "planted_entries", f"caught {caught}/{n}, false {len(false)}/{len(seen)}",
                  f"≥ {ec['E6_caught']:.0%} caught, ≤ {ec['E6_false_alarm']:.0%} false", None, "", ev,
                  pool={"caught": caught, "planted": n, "false": len(false), "flags": len(seen)})
