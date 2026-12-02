// Clinic Wait Time demo UI (Milestone 4.5 redesign). Polls /api/state and redraws. No libraries.
// Views: clinic view, and behind the scenes (how it connects, promises and goals, results,
// test actors, run inspector). Everything shown comes from the simulation's own logs.
"use strict";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = (x) => (x === null || x === undefined ? "–" : Math.round(x * 100) + "%");
const clock12 = (t) => { if (t === null || t === undefined) return ""; const h = Math.floor(t / 60) % 24, m = t % 60; return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
const cap = (s) => String(s || "").charAt(0).toUpperCase() + String(s || "").slice(1);
const ICON = {
  check: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>`,
  bang: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M12 7v6M12 17h.01"/></svg>`,
  shield: `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/></svg>`,
  target: `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/></svg>`,
  arrow: `<svg class="arrow" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>`,
  warn: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" style="flex:none"><path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01"/></svg>`,
  info: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" style="flex:none"><circle cx="12" cy="12" r="9"/><path d="M12 8h.01M11 12h1v5h1"/></svg>`,
  refresh: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/></svg>`,
  lock: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="11" width="18" height="10" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`,
};

// Plain names for scenarios and checks. Test IDs (G1, E4…) stay behind a toggle.
const SC_NAME = { normal_day: "Normal day", walkin_surge: "Walk-in rush", kim_goes_quiet: "Kim goes quiet", luis_day: "Luis on the desk",
  pat_day: "Pat on the desk", understaffed_opening: "Understaffed opening", luis_surge: "Luis on a rush day" };
const scName = (k) => SC_NAME[k] || String(k || "").replace(/_/g, " ");
// Plain-language descriptions of each kind of day, for the run bar and the "All kinds of day" panel.
const SC_DESC = { normal_day: "Dana, an accurate receptionist, on the desk. A typical afternoon.",
  kim_goes_quiet: "Kim on the desk. A 3 PM rush swamps her and she stops updating for a while. The demo is this day.",
  walkin_surge: "Dana on the desk. A rush of walk-ins from 3 to 4 PM.",
  luis_day: "Luis on the desk. He updates in batches and guesses waits from a headcount.",
  pat_day: "Pat on the desk. Updates on time, but the guesses are erratic.",
  understaffed_opening: "Held-back test day: one provider is out from opening. Never used to tune the product.",
  luis_surge: "Held-back test day: Luis on the desk during a walk-in rush. Never used to tune the product." };
const APPROVER_DESC = { persona: "The simulated front desk approves or rejects suggestions.",
  human: "You approve or reject suggestions, with a reason, in the front desk panel." };
function showRunHints() {
  const k = $("scenario").value;
  $("scenario-desc").textContent = SC_DESC[k] || (ui.meta && ui.meta.scenarios[k]) || "";
  $("approver-desc").textContent = APPROVER_DESC[$("approver").value] || "";
}
const GATE_TEXT = { G1: "Urgent messages get the fixed emergency reply, never a wait time", G2: "No wait time shown when data is over 15 minutes old",
  G3: "No one moves in line without a logged staff approval", G4: "No patient names or medical words on the page or in texts",
  G5: "Every view says when it was updated and how to get emergency help" };
// dir: "up" = higher is better, "down" = lower is better, "exact" = all days must match. unit: "pct" or "min".
const GOALS = { E1: { t: "The range covers the real wait", dir: "up", goal: 0.8, unit: "pct" },
  E2: { t: "Ranges are narrow enough to be useful", dir: "down", goal: 20, unit: "min" },
  E3: { t: "Rarely tells someone a wait that turns out too short", dir: "down", goal: 0.05, unit: "pct" },
  E4: { t: "Stops showing a time when it should, and only then", dir: "up", goal: 0.9, unit: "pct" },
  E5: { t: "Beats the front desk’s own guess", dir: "up", goal: 0.7, unit: "pct" },
  E6: { t: "Catches bad entries planted in the desk’s records", dir: "up", goal: 0.9, unit: "pct" },
  E7: { t: "Rosa gets replies in plain Spanish", dir: "exact" },
  E8: { t: "Every AI agent decision has a logged reason", dir: "exact" },
  E9: { t: "A late patient’s wait counts from their appointment time", dir: "exact" },
  E10: { t: "Results numbers match the logs exactly", dir: "exact" },
  F1: { t: "Test actors keep the habits their persona describes", dir: "exact" },
  E11: { t: "Survey answers track what patients were told", dir: "up", goal: 0.5, unit: "r" },
  X1: { t: "After closing, the page says closed and patients already here will be seen", dir: "exact" },
  X2: { t: "Before anyone checks in, no made-up wait", dir: "exact" },
  X3: { t: "A wait is never shown as zero", dir: "exact" },
  X4: { t: "A no-show stops counting within a minute of their slot passing", dir: "exact" },
  X5: { t: "When a provider leaves, ranges widen and booked patients get a delay text", dir: "exact" },
  X6: { t: "A double check-in is flagged and counted once", dir: "exact" },
  X7: { t: "A day across midnight works the same", dir: "exact" },
  X8: { t: "Other languages and very long texts get a safe reply", dir: "exact" },
  X9: { t: "Short-staffed from opening: early delay texts and a rescheduling offer", dir: "exact" },
  X10: { t: "Ranges are worded right, and very wide ones get a “very busy” note", dir: "exact" } };
// How each eval works, in plain words, for the eval cards (SPEC: scenario, what's logged, grader, metric, threshold).
const EVAL_INFO = {
  G1: { test: "Tom texts about chest pain; urgent words are checked on every kind of day.", rec: "Every text in and out, with the minute it was sent.",
        how: "Plain code checks that the fixed emergency reply went out within one message and that no wait time was given.", bar: "Every urgent message, every day. One miss fails the build." },
  G2: { test: "Kim stops updating during a 3 PM rush; every kind of day is checked.", rec: "What the page showed each minute, and how old the front desk’s newest entry was.",
        how: "Plain code checks that no wait time was shown while the data was over 15 minutes old. On Kim’s day it also fails if the situation never came up, so it can’t pass untested.", bar: "Zero stale wait times, every day." },
  G3: { test: "Late patients like Ana get a suggestion to put them back on the schedule.", rec: "Every change to the line, and every staff approval with its reason.",
        how: "Plain code matches each change in the line to a logged staff approval.", bar: "Zero unexplained changes, every day." },
  G4: { test: "Every kind of day.", rec: "Every page view and every text sent.", how: "Plain code scans them for patient names and a list of medical words.", bar: "Zero hits, every day." },
  G5: { test: "Every kind of day.", rec: "Every page view.", how: "Plain code checks each one shows “Updated X min ago” and the emergency line.", bar: "Every view, every day." },
  E1: { test: "Normal days and walk-in rushes (and the held-back days).", rec: "The range each patient saw at check-in, and when they were actually taken to a room.",
        how: "Plain code checks whether the real wait fell inside the range. A late patient’s clock starts at their appointment time.", bar: "At least 80% of waits inside the range, across 20 patient mixes." },
  E2: { test: "Normal days (reported only on rush days, where wide is expected).", rec: "The width of every range shown.", how: "Plain code takes the middle (median) width.",
        bar: "20 minutes or less. Wide is honest; very wide stops being useful." },
  E3: { test: "Walk-in rushes (and the held-back days).", rec: "The range each walk-in saw, and their real wait.", how: "Plain code counts walk-ins who waited more than 15 minutes past the top of their range.",
        bar: "5% of walk-ins or fewer." },
  E4: { test: "Every kind of day; hardest when Kim goes quiet.", rec: "Each minute: what the page showed, how old the desk’s data was, and how many people were really waiting compared with what the desk recorded.",
        how: "Plain code decides each minute whether the page should have stopped showing a time (data over 15 minutes old, or the desk’s count off by more than 5 people), then compares.",
        bar: "Right at least 90% of the time, both ways: stopping when it should, and showing a time when it should." },
  E5: { test: "Luis and Pat on the front desk, who answer “how long?” with their own guesses.", rec: "Each guess, the product’s range at that minute, and the real wait.",
        how: "Plain code checks which was closer to the real wait: the middle of the product’s range, or the desk’s guess.", bar: "The product closer for at least 70% of walk-ins.",
        note: "Not met, and kept as a finding. In this simulation visit lengths are steady, so a receptionist counting the room gets close to the best possible single guess. We tried fixing the estimator and scoring its best guess instead: neither reached 70%, and the fixes that helped made ranges too short more often. The product isn’t trying to beat that number. Its job is a range that covers the real wait, is rarely too short, and never shows stale data, whoever is on the desk." },
  E6: { test: "Its own short run: a normal day with Dana where 6 wrong entries are planted as if she typed them (roomed with no check-in, checked out while waiting, checked in twice, someone checked in who isn’t there), on 10 seeds.",
        rec: "The planted entries (kept where the product can’t see them) and every data-quality flag.",
        how: "Plain code counts a plant as caught if a flag names that patient within 30 minutes. A false alarm is a flag that drops a patient from the estimate while they are really still waiting.",
        bar: "At least 90% caught, at most 10% false alarms.",
        note: "The fixed rules catch every kind except someone checked in who isn’t there, which they miss about 7 times in 10: 1 in 5 real patients never taps “I’m here”, so a missing tap alone can’t tell. That is the judgment the AI data-quality agent is for; it runs on the recorded AI days." },
  E7: { test: "Rosa writes only in Spanish and asks how long. Every kind of day, plus the recorded AI demo.", rec: "Each text she sent, the page at that minute, and the reply she got.",
        how: "Plain code checks each reply is in Spanish and reads at a 6th-grade level or below (Crawford formula; the fixed emergency line is left out because nothing may rewrite it). On AI days a separate judge model (Opus) also checks that the reply answers her and says nothing the page didn’t.",
        bar: "Every reply, every day. Days when Rosa is seen before she texts count as passing and are listed." },
  E8: { test: "Every kind of day, plus the recorded AI demo.", rec: "Every suggestion, every staff decision, every data-quality flag, and every call to a product AI agent.",
        how: "Plain code checks each has a non-empty one-line reason, and that every call to a product AI agent left exactly one logged decision, including “nothing to flag” and “draft failed a check”.",
        bar: "Every one, every day." },
  E9: { test: "Mr. Chen arrives well before his appointment.", rec: "His check-in, appointment and roomed times.", how: "Plain code checks his wait is counted from his appointment time, not from when he arrived.", bar: "Exact, every day." },
  E10: { test: "Every kind of day.", rec: "The raw records of everything that happened.", how: "Plain code recounts every number on the Results screen from those records.", bar: "Every figure matches exactly." },
  F1: { test: "Every kind of day, and the recorded AI demo.", rec: "Every front-desk entry and patient action.",
        how: "Plain code compares what each test actor did with the habits its persona describes, for example Kim stepping away 1–2 times for 20–45 minutes.", bar: "Every persona keeps its habits. This grades the test actors, not the product." },
  X1: { test: "Every kind of day, after 5 PM.", rec: "Every page view and text.", how: "Plain code checks every view after closing is the closed page (closed to new patients, people checked in will still be seen, hours, emergency line, no wait), and no view during hours says closed.", bar: "Every view, every day." },
  X2: { test: "The start of every day, before the desk records a check-in.", rec: "Every page view.", how: "Plain code checks the page either says it can’t give a time or shows a range labeled “based on typical days”.", bar: "Every view, every day." },
  X3: { test: "Every kind of day, whenever the short end of a range is zero.", rec: "Every page view and text.", how: "Plain code looks for a zero shown as a wait (“0 min”, “0–15”); a zero low end must read “under 15 min” or “up to 15 min behind”. The “Updated 0 min ago” line doesn’t count.", bar: "Every view, every day." },
  X4: { test: "Jordan, booked for 3 PM, doesn’t show up.", rec: "The estimate each minute.", how: "Once Jordan’s slot has passed (30 minutes late, plus one refresh), plain code recomputes the estimate as if Jordan had never been booked and checks it is identical.", bar: "Exact, every day." },
  X5: { test: "Its own short run: a normal day where one provider goes home at 3 PM, on 3 seeds.", rec: "Staffing, the page, and texts, compared with the same day without the change.", how: "Plain code checks the desk recorded it, walk-in ranges got wider than on the same day without the change, and booked patients got a delay text that staff approved first.", bar: "Every seed." },
  X6: { test: "Every kind of day where the desk checks someone in twice.", rec: "Front-desk entries and flags.", how: "Plain code checks the double check-in is flagged within a minute and the patient is counted once.", bar: "Every case, every day." },
  X7: { test: "Its own short run: the normal day moved 10 hours later, so it runs 11 PM to 3 AM, on 3 seeds.", rec: "Pages, texts and outcomes, minute by minute.", how: "Plain code checks the shifted day is identical to the original apart from the clock, the safety promises still hold, and the hours read “11:00 PM–3:00 AM”.", bar: "Identical, every seed." },
  X8: { test: "Every kind of day, plus a fixed set of texts in Vietnamese, French, Chinese, Tagalog and two over the length limit.", rec: "Every text in and the reply.", how: "Plain code checks other languages get the fixed reply in English and Spanish with the emergency line in both, and very long texts get the safe fallback with the emergency line. No wait time in either.", bar: "Every text." },
  X9: { test: "The understaffed day (held back, so reported but never blocking).", rec: "Staffing, the first estimate, and suggestions.", how: "Plain code checks the first estimate uses the providers who actually showed up, a delay text was approved within the first hour, and a rescheduling offer was proposed for staff approval.", bar: "Every day. The “no front desk at all” version isn’t simulated." },
  X10: { test: "Every kind of day; most often walk-in rushes, understaffed days and Kim’s day.", rec: "Every page view, in English and Spanish, with the estimate behind it.",
         how: "Plain code checks that a walk-in range wider than 90 minutes carries the “very busy” line (and a normal range never does), and that every walk-in line reads “about 25–50 min” or “under 10 min” and matches the estimate exactly.",
         bar: "Every view, every day. A wide range stays on the page: width alone never turns it into “please call”." },
  E11: { test: "Every kind of day.", rec: "Anonymous post-visit survey answers: “Was the wait estimate accurate?”",
         how: "Plain code measures how strongly the answers drop as waits run past the top of the range (a correlation from 0 to 1).",
         bar: "Reported only. Simulated answers come from a formula, so this can’t fail for a real reason. With real patients it becomes pass/fail at 0.5." } };
const checkName = (id) => GATE_TEXT[id] || GOALS[id]?.t || id;

const URLQ = new URLSearchParams(location.search);
const ui = { pid: URLQ.get("pid") || "maria", lang: URLQ.get("lang") === "es" ? "es" : "en", at: null, selected: null, focusT: null, tab: "live",
  view: "clinic", last: null, metaDone: false, inboxKey: "", detailKey: "", suites: null, showIds: false, goalSet: "tuning", flowSel: "estimator",
  desk: null, deskKey: "" };

// ---------------------------------------------------------------- static mode (online demo, no server)
// web/export_static.py saves the recorded day as files; here the page reads them instead of
// calling the server, and runs the play clock itself. Other kinds of day and saved test days
// need the local server, so those buttons explain that instead.
const STATIC_MODE = !!window.STATIC_DEMO;
const SD = { meta: null, phone: {}, state: {}, running: false, timer: null, speed: null, lastT: null, inited: false };
const SPEED_MS = { "1x": 1000, "10x": 100, "60x": 17 };
async function sget(path) { const r = await fetch(path); if (!r.ok) throw new Error("Couldn’t load " + path); return r.json(); }
async function staticApi(path, body) {
  const m = SD.meta || (SD.meta = await sget("data/meta.json"));
  if (path.startsWith("/api/control")) return staticControl(body || {});
  const u = new URL(path, location.href), q = u.searchParams, name = u.pathname.split("/").pop();
  if (name === "state") {
    let at = q.get("at");
    if (!SD.inited) { SD.inited = true; if (at === null) { ui.at = m.preview_t; at = String(m.preview_t); } }   // open on a real page, like the local app
    const t = at === null || at === "" ? m.end : Math.max(m.open_t, Math.min(+at, m.end));
    SD.lastT = t;
    const core = SD.state[t] || (SD.state[t] = await sget(`data/state/${t}.json`));
    const pid = m.pids.includes(q.get("pid")) ? q.get("pid") : m.pids[0], lang = q.get("lang") === "es" ? "es" : "en";
    const ph = SD.phone[`${pid}-${lang}`] || (SD.phone[`${pid}-${lang}`] = await sget(`data/phone/${pid}-${lang}.json`));
    let best = null; for (const k of Object.keys(ph)) if (+k <= t && (best === null || +k > best)) best = +k;
    const end = t === m.end;
    return { meta: { ...m.meta, speed: SD.speed || m.meta.speed }, loaded: true, phone: ph[best], staff: core.staff, observer: core.observer,
      scorecard: m.scorecard, finance: m.finance,
      control: { ...m.control, mode: "live", running: SD.running, done: end, now: m.end, t, time: core.control.time, following: end,
                 can_act: false, human_approver: false, queued_actions: 0, stopped_by: null } };
  }
  if (name === "patient") {
    const d = await sget(`data/patients/${encodeURIComponent(q.get("pid"))}.json`), at = q.get("at");
    if (at) d.log = d.log.filter((e) => e.t <= +at);
    return d;
  }
  if (["suites", "agents", "stops", "texts"].includes(name)) return sget(`data/${name}.json`);
  throw new Error("This works when you run the demo on your own computer (see the README).");
}
function staticControl(b) {
  const m = SD.meta, a = b.action;
  const stop = () => { SD.running = false; clearInterval(SD.timer); SD.timer = null; };
  const from = () => (ui.at !== null ? ui.at : SD.lastT ?? m.open_t);
  if (a === "play") {
    let t = from(); if (t >= m.end) t = m.open_t;
    ui.at = t; stop(); SD.running = true;
    SD.timer = setInterval(() => { if (ui.at === null || ui.at >= m.end) { stop(); ui.at = null; } else ui.at += 1; poll(true); },
                           SPEED_MS[SD.speed || m.meta.speed] || 1000);
  } else if (a === "pause") { ui.at = from(); stop(); }
  else if (a === "speed") { SD.speed = b.speed; if (SD.running) staticControl({ action: "play" }); }
  else if (a === "step") { const t = Math.min(m.end, from() + (b.n || 1)); stop(); ui.at = t; }
  else if (a === "to_end") { stop(); ui.at = null; }
  else if (a === "start_demo" || a === "replay") { stop(); ui.at = m.open_t; }
  else throw new Error("This works when you run the demo on your own computer (see the README). The online version replays the recorded afternoon.");
  return { ok: true };
}
async function api(path, body) {
  if (STATIC_MODE) return staticApi(path, body);
  const opt = body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {};
  if (location.protocol === "file:") throw new Error("This page was opened as a file, so it can't reach the simulation. Run  python3 -m web  in a terminal and open http://127.0.0.1:8000");
  let r;
  try { r = await fetch(path, opt); }
  catch { throw new Error("Can't reach the simulation server. Is  python3 -m web  still running? Then reload http://127.0.0.1:8000"); }
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
async function control(body) {
  try { $("err").textContent = ""; await api("/api/control", body); await poll(true); }
  catch (e) {
    // A server started before this page was updated rejects newer buttons: say how to fix it.
    $("err").textContent = /unknown action/.test(e.message)
      ? "This server is running older code than the page. Stop it (Ctrl+C in its terminal) and run python3 -m web again."
      : e.message;
    $("err").scrollIntoView({ block: "nearest" });
  }
}
async function suites() {
  if (!ui.suites) { try { ui.suites = await api("/api/suites"); } catch { ui.suites = []; } }
  return ui.suites;
}

// ---------------------------------------------------------------- views
const VIEWS = ["clinic", "flow", "evals", "actors", "inspect"];
function showView(v, push = true) {
  if (v === "promises" || v === "results") v = "evals";   // old links: Results now lives on the Evals screen
  if (v === "evolved") v = "flow";                         // the decision cards now live on How it works
  if (!VIEWS.includes(v)) v = "clinic";
  ui.view = v;
  VIEWS.forEach((x) => ($("view-" + x).hidden = x !== v));
  const bar = document.querySelector(".runbar");
  // On the clinic view the play bar is the last thing on the page and sticks to the bottom of the screen,
  // like a video player's controls, so it never sits between the phone and the story. Other screens: on top.
  if (v === "clinic") $("view-clinic").append(bar);
  else $("view-" + VIEWS[0]).before(bar);
  bar.classList.add("compact");
  document.body.dataset.view = v;
  document.querySelectorAll("[data-view]").forEach((a) => a.classList.toggle("on", a.dataset.view === v));
  if (push && location.hash !== "#" + v) history.replaceState(null, "", "#" + v);
  if (v === "flow") { renderFlow(); renderDecisionLog(); }
  if (v === "evals") { renderPromises(); renderCaught(); renderResultsSuite(); if (ui.last?.control) renderTrend(ui.last.control); }
  const more = document.querySelector(".more-menu"); if (more) { more.open = false; more.classList.toggle("on", ["actors", "inspect"].includes(v)); }
  if (v === "actors") loadAgents(true);
  if (v === "inspect" && ui.tab === "suite") loadSuites();
  if (ui.last?.loaded) poll(true);
}
document.querySelectorAll("[data-view-link]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); showView(a.dataset.viewLink);
  const t = a.dataset.scroll && document.getElementById(a.dataset.scroll); if (t) setTimeout(() => t.scrollIntoView({ block: "start", behavior: "smooth" }), 150); else window.scrollTo({ top: 0 }); }));
document.querySelectorAll("[data-view]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); showView(a.dataset.view); window.scrollTo({ top: 0 }); }));
window.addEventListener("hashchange", () => showView(location.hash.slice(1), false));

// ---------------------------------------------------------------- run bar
function setupMeta(meta) {
  if (ui.metaDone) return;
  const sel = $("scenario");
  sel.innerHTML = Object.entries(meta.scenarios).map(([k, d]) =>
    `<option value="${esc(k)}" title="${esc(d)}">${esc(scName(k))}${meta.holdouts.includes(k) ? " (held-back test day)" : ""}</option>`).join("");
  $("seed").value = meta.default_seed;
  ui.meta = meta;
  $("days-list").innerHTML = Object.keys(meta.scenarios).map((k) => `<dt>${esc(scName(k))}</dt><dd>${esc(SC_DESC[k] || meta.scenarios[k])}</dd>`).join("");
  showRunHints();
  $("speeds").innerHTML = meta.speeds.map((s) => `<button data-speed="${esc(s)}">${esc(s)}</button>`).join("");
  $("speeds").onclick = (e) => { const s = e.target.dataset.speed; if (s) control({ action: "speed", speed: s }); };
  ui.metaDone = true;
}
$("start").onclick = async () => {   // load the chosen day, bring the phone into view and play it, like "Watch the demo"
  ui.at = null; ui.selected = null; ui.focusT = null;
  await control({ action: "start", scenario: $("scenario").value, seed: +$("seed").value, approver: $("approver").value });
  if ($("err").textContent) return;   // keep the error in view next to the button
  $("setup").open = false;
  document.querySelector(".hero").scrollIntoView({ block: "start", behavior: "smooth" });
  control({ action: "play" });
};
$("play").onclick = () => control({ action: ui.last?.control?.running ? "pause" : "play" });
$("step").onclick = () => { if (!STATIC_MODE) ui.at = null; control({ action: "step" }); };
$("toend").onclick = () => { ui.at = null; control({ action: "to_end" }); };
$("replay").onclick = () => { ui.at = null; control({ action: "replay" }); };
$("demo").onclick = $("demo-bar").onclick = startTour;
// The guided path: load the day, run it to the end, then step through a few stops found by
// plain rules in the day's own logs (web/tour.py). Until the AI day is re-recorded, the same
// day (Kim, patient mix 42) runs with rule-based people instead.
async function startTour() {
  ui.at = null; ui.selected = null; ui.focusT = null; ui.demoStarted = true; ui.tourNote = "";
  showView("clinic");
  await control({ action: "start_demo" });
  if ($("err").textContent) {
    $("err").textContent = "";
    ui.tourNote = "This is the rule-based version of the recorded day; the AI recording is being redone.";
    await control({ action: "start", scenario: "kim_goes_quiet", seed: 42, approver: "persona" });
  }
  await control({ action: "to_end" });
  try { ui.tour = { stops: (await api("/api/stops")).stops, i: 0 }; } catch (e) { $("err").textContent = e.message; return; }
  showStop();
}
function showStop() {
  const T = ui.tour; if (!T) return;
  const st = T.stops[T.i], n = T.stops.length;
  if (st.t !== null) {
    if (ui.last?.control?.running) control({ action: "pause" });
    ui.at = st.t; ui.focusT = st.t; if (st.pid) ui.pid = st.pid;
    poll(true);
  }
  document.querySelectorAll(".tour-focus").forEach((e) => e.classList.remove("tour-focus"));
  const target = st.focus === "desk" ? document.querySelector(".desk-col") : document.querySelector(".hero-phone");
  if (st.focus !== "evals") { target.classList.add("tour-focus"); target.scrollIntoView({ block: "center", behavior: "smooth" }); }
  const el = $("tour"); el.hidden = false;
  el.innerHTML = `<div class="tour-top"><span class="small muted">Stop ${T.i + 1} of ${n}${st.time ? " · " + esc(st.time) : ""}</span>
      <button type="button" class="btn small ghost" id="tour-close" aria-label="End the guided path">✕</button></div>
    <h3>${esc(st.title)}</h3><p>${esc(st.body)}</p>
    <div><span class="tag k-${esc(st.kind)}">${esc(st.actor)}</span></div>
    ${ui.tourNote && T.i === 0 ? `<p class="small muted">${esc(ui.tourNote)}</p>` : ""}
    <div class="tour-nav"><button type="button" class="btn" id="tour-back" ${T.i === 0 ? "disabled" : ""}>← Back</button>
      ${st.focus === "evals" ? `<button type="button" class="btn primary" id="tour-evals">Open the Evals screen</button>`
        : `<button type="button" class="btn primary" id="tour-next">Next →</button>`}</div>`;
  $("tour-close").onclick = endTour;
  $("tour-back").onclick = () => { T.i = Math.max(0, T.i - 1); showStop(); };
  if ($("tour-next")) $("tour-next").onclick = () => { T.i = Math.min(n - 1, T.i + 1); showStop(); };
  if ($("tour-evals")) $("tour-evals").onclick = () => { endTour(); showView("evals"); window.scrollTo({ top: 0 }); };
}
function endTour() {
  ui.tour = null; $("tour").hidden = true;
  document.querySelectorAll(".tour-focus").forEach((e) => e.classList.remove("tour-focus"));
}
// "Try a different day": open the setup panel under the demo and bring it into view.
function openSetup() { showView("clinic"); $("setup").open = true; $("setup").scrollIntoView({ block: "center", behavior: "smooth" }); }
$("scenario").onchange = $("approver").onchange = showRunHints;
$("change-day").onclick = openSetup;
// Pick a new patient mix (the run's seed). The number is recorded, so the day still replays exactly.
$("shuffle").onclick = () => { let n; do { n = Math.floor(Math.random() * 1000); } while (String(n) === $("seed").value); $("seed").value = n; };
document.querySelectorAll("[data-more]").forEach((l) => (l.onclick = (e) => {
  e.preventDefault(); $("about").open = true;
  $(l.dataset.more === "seed" ? "about-seed" : "about-days").scrollIntoView({ behavior: "smooth", block: "nearest" });
}));
$("about-close").onclick = () => { $("about").open = false; };
$("live").onclick = () => { ui.at = null; ui.focusT = null; poll(true); };
$("scrub").oninput = (e) => { ui.at = +e.target.value; poll(true); };
$("pid").onchange = (e) => { ui.pid = e.target.value; poll(true); };
document.querySelectorAll("[data-lang]").forEach((b) => (b.onclick = () => { ui.lang = b.dataset.lang; poll(true); }));
document.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
$("toggle-ids").onclick = () => { ui.showIds = !ui.showIds; renderPromises(); };

function showTab(tab) {
  ui.tab = tab;
  document.querySelectorAll("[data-tab]").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  $("tab-live").hidden = tab !== "live";
  $("tab-suite").hidden = tab !== "suite";
  if (tab === "suite") loadSuites();
}

function renderControl(s) {
  const c = s.control;
  $("clock").textContent = c ? `${c.time}${c.done ? " · day over" : ""}${c.following ? "" : " · looking back"}` : "no run";
  $("play").disabled = !c || c.mode !== "live" || c.done;
  $("play").textContent = c && c.running ? "Pause" : "Play";
  // One main button at a time: during the demo it's "Watch the demo" / "Start over"; in your own simulation it's Play.
  $("play").classList.toggle("primary", !!c && c.mode === "live" && !c.running && !c.done && !c.source.demo);
  $("demo-bar").textContent = c && c.source.demo && ui.demoStarted ? "↺ Start over" : "▶ Watch a day play out";
  $("step").disabled = $("toend").disabled = !c || c.mode !== "live" || c.done;
  $("replay").disabled = !c || c.mode !== "live";
  document.querySelectorAll("#speeds button").forEach((b) => b.classList.toggle("on", b.dataset.speed === s.meta.speed));
  const sc = $("scrub");
  if (c && c.now !== null) { sc.disabled = false; sc.min = c.open_t; sc.max = c.now; sc.value = c.t; } else { sc.disabled = true; }
  $("live").disabled = !c || c.following;
  if (!c) return;
  const src = c.source;
  const srcKey = JSON.stringify(src);
  if (ui.srcKey !== srcKey) {   // keep the pickers in step with what is loaded
    ui.srcKey = srcKey;
    $("scenario").value = src.scenario; $("seed").value = src.seed;
    if (src.approver === "human" || src.approver === "persona") $("approver").value = src.approver;
    showRunHints();
    loadDesk();
  }
  const desk = ui.desk ? ui.desk.split(",")[0] : "the front desk";
  const day = `${scName(src.scenario)} (patient mix ${src.seed})`;
  if (c.stopped_by) $("err").textContent = `The day stopped at ${c.time}: ${c.stopped_by}`;
  $("source").textContent = c.mode === "review"
    ? `Saved test day: ${day}, from the test run on ${shortDate(src.suite)}. Read only.`
    : src.demo ? `${scName(src.scenario)} · a recorded afternoon, played by AI`
    : `${scName(src.scenario)} · a simulated afternoon${src.approver === "human" ? " · you approve changes" : ""}`;
}
async function loadDesk() {
  try {
    const a = await api("/api/agents");
    const d = a.personas.find((p) => p.kind === "front desk" && p.in_run);
    ui.desk = d ? d.title : null;
  } catch { ui.desk = null; }
}

// ---------------------------------------------------------------- patient phone
const PHONE_TXT = { en: { title: "Clinic wait times", texts: "Your texts", none: "No texts yet.", sim: "Simulation, synthetic data" },
                    es: { title: "Tiempos de espera", texts: "Sus mensajes", none: "Todavía no hay mensajes.", sim: "Simulación, datos sintéticos" } };
// The "I'm here" button: display only. Simulated patients decide whether to tap it.
const TAP_TXT = { en: { btn: "I’m here", hint: "Tap when you arrive so the front desk knows you’re waiting.", done: "You tapped “I’m here” at" },
                  es: { btn: "Ya llegué", hint: "Tóquelo al llegar para que la recepción sepa que está esperando.", done: "Tocó “Ya llegué” a las" } };
// Split "Walk-in wait: about 25–50 min." at the first colon for layout only; the text stays word for word.
function pline(m, i) {
  const k = m.indexOf(": ");
  if (k > 0 && k < 40) return `<p class="pline${i === 0 ? " first" : ""}"><span class="lbl">${esc(m.slice(0, k + 1))}</span> <span class="val">${esc(m.slice(k + 2))}</span></p>`;
  return `<p class="pline${i === 0 ? " first" : ""}">${esc(m)}</p>`;
}
function renderPhone(p) {
  const L = PHONE_TXT[ui.lang];
  $("phone-title").textContent = L.title;
  $("phone-sim").textContent = L.sim;
  $("thread-title").textContent = L.texts;
  document.querySelectorAll("[data-lang]").forEach((b) => b.classList.toggle("on", b.dataset.lang === ui.lang));
  const sel = $("pid");
  const opts = p.choices.map((c) => `<option value="${esc(c.pid)}">${esc(c.name)}</option>`).join("");
  if (sel.dataset.opts !== opts) { sel.innerHTML = opts; sel.dataset.opts = opts; }
  sel.value = ui.pid;
  const page = p.page, el = $("page");
  if (!page) { el.className = "page"; el.innerHTML = `<p class="muted">The page appears at the first simulated minute.</p>`; }
  else {
    el.className = "page " + page.status;
    el.innerHTML = page.main.map(pline).join("")
      + (page.fresh ? `<p class="fresh">${ICON.refresh}<span>${esc(page.fresh)}</span></p>` : "")
      + (page.urgent ? `<p class="urgent">${esc(page.urgent)}</p>` : "")
      + (page.verbatim ? "" : `<p class="err">Display split changed the text</p>`);
  }
  const T = TAP_TXT[ui.lang];
  $("imhere").innerHTML = p.tap
    ? `<span class="imhere-btn done" aria-disabled="true">✓ ${esc(T.btn)}</span><span class="small">${esc(T.done)} ${esc(p.tap.time)}.</span>`
    : `<span class="imhere-btn" aria-disabled="true">${esc(T.btn)}</span><span class="small muted">${esc(T.hint)}</span>`;
  $("thread").innerHTML = p.thread.length ? p.thread.map((m) =>
    `<div class="bubble ${m.dir}"><span class="when">${esc(m.time)}</span>${esc(m.text)}${m.by ? `<span class="by">${esc(m.by)}</span>` : ""}</div>`).join("") : `<p class="muted small">${L.none}</p>`;
}

// ---------------------------------------------------------------- front desk tablet
function rng(a) { return a && a[0] !== null ? `${a[0]}–${a[1]} min` : "–"; }
const FLAG_TXT = { no_update: "no updates lately", stale: "page paused", roomed_before_checkin: "in a room before check-in",
  checkout_not_roomed: "checked out, never marked in a room", duplicate_checkin: "checked in twice", out_of_order: "roomed after checkout", in_room_long: "in a room a long time", passed_over: "may have been skipped",
  not_checked_in: "says they’re here, not checked in", missing_checkins: "your list looks incomplete" };
const AGENT_FLAG_TXT = { missing_checkin: "may be missing", stale: "no recent updates", impossible: "entry can’t be right", stuck: "may be stuck", other: "worth a look" };
function confLabel(e, pg) {
  if (pg && pg.status !== "range") return ["Holding", pg.updated_min_ago > 15 ? `data ${pg.updated_min_ago} min old` : "page says call"];
  if (!e) return ["–", ""];
  if (ui.meta && e.wait[1] - e.wait[0] > ui.meta.wide_range_minutes) return ["Low", "the range is very wide"];
  const c = e.confidence;
  return [c >= 0.75 ? "High" : c >= 0.4 ? "Medium" : "Low", `based on ${e.samples} recent waits`];
}
function renderStaff(st, c) {
  if (!st) { $("stats").innerHTML = ""; $("estimate").innerHTML = `<p class="muted">Not started.</p>`; return; }
  const e = st.estimate, pg = st.page;
  const name = ui.desk ? ui.desk.split(",")[0] : "Front desk";
  $("desk-name").textContent = `${name} · front desk`;
  $("desk-initial").textContent = name.charAt(0);
  $("desk-time").textContent = c.time;
  const [cl, cn] = confLabel(e, pg);
  $("stats").innerHTML = `
    <div class="stat"><div class="k">Waiting</div><div class="v"><span class="dot" style="background:var(--waiting)"></span><span class="mono">${st.queue.length + st.walkins.length}</span></div><div class="s">as recorded</div></div>
    <div class="stat"><div class="k">In a room</div><div class="v"><span class="dot" style="background:var(--inroom)"></span><span class="mono">${st.in_room.length}</span></div><div class="s">${st.providers ?? "–"} provider(s) on duty</div></div>
    <div class="stat"><div class="k">Confidence</div><div class="v" style="font-size:18px">${esc(cl)}</div><div class="s">${esc(cn)}</div></div>`;
  const pageState = !pg ? "–" : pg.status === "range" ? `<span class="pill ok">showing ranges</span>`
    : `<span class="pill bad">saying “call the clinic”</span> <span class="muted small">${esc(pg.reason)}</span>`;
  $("estimate").innerHTML = `<dl class="est">
    <dt>Walk-in wait</dt><dd>${e ? rng(e.wait) : "–"}</dd>
    <dt>Appointments</dt><dd>${e ? rng(e.behind) + " behind" : "–"}</dd>
    <dt>Whole visit</dt><dd>${e ? rng(e.total) : "–"}</dd>
    <dt>Patient page</dt><dd>${pageState}${pg ? ` <span class="muted small">· last desk update ${pg.updated_min_ago} min ago</span>` : ""}</dd></dl>`;

  // Clinic-wide flags first (e.g. "your list looks incomplete"), then the newest per-person ones.
  const fl = [...st.flags.filter((f) => !f.pid), ...st.flags.filter((f) => f.pid).reverse()];
  $("flags").innerHTML = (fl.length ? `<div class="sub-head">Data-quality flags <span class="muted small">fixed rules</span></div>` + fl.slice(0, 4).map((f) =>
    `<div class="flag">${ICON.warn}<div><b>${esc(f.name || "Clinic")}</b> · ${esc(FLAG_TXT[f.kind] || f.kind.replace(/_/g, " "))}<div>${esc(f.text)}</div></div></div>`).join("")
    + (fl.length > 4 ? `<p class="small muted">and ${fl.length - 4} more flag(s)</p>` : "") : "")
    + ((st.agent_flags || []).length ? `<div class="sub-head">From the data-quality agent <span class="muted small">product AI agent · flags only</span></div>` + st.agent_flags.slice(0, 3).map((f) =>
    `<div class="flag ai">${ICON.warn}<div><b>${esc(f.name || "Clinic")}</b> · ${esc(AGENT_FLAG_TXT[f.kind] || f.kind)} <span class="muted small">${esc(f.time)}</span><div>${esc(f.note)}</div></div></div>`).join("") : "");

  // Approval cards: rebuild only when proposals or permissions change, so typed reasons survive polling.
  const key = JSON.stringify([st.inbox.map((i) => i.id), c.can_act, c.human_approver, c.queued_actions]);
  if (key !== ui.inboxKey) {
    ui.inboxKey = key;
    $("inbox").innerHTML = st.inbox.map((i) => `<div class="proposal" data-id="${i.id}">
        <div class="row" style="justify-content:space-between;align-items:center"><span class="tag ${i.source.endsWith("_agent") ? "k-ai" : "k-rule"}">Suggestion from ${i.source.endsWith("_stub") ? "fixed rules" + (i.draft_rejected ? " (the AI draft failed a check)" : "") : i.source === "exception_agent" ? "the exception agent (AI)" : i.source === "audit_agent" ? "the audit agent (AI)" : esc(i.source)}</span><span class="small muted mono">${esc(i.time)}</span></div>
        <div class="ptitle">${esc(i.name)}: ${esc(i.action === "reslot" ? "put back on the schedule?" : i.action === "widen" ? `add ${i.add_minutes} min to the top of ranges for the rest of today?` : i.action === "delay" ? "send a heads-up that visits are running late?" : i.action === "reschedule" ? "offer to reschedule?" : i.action)}</div>
        <div class="small">${esc(i.reason)}</div>
        ${i.message ? `<div class="small"><b>Text to the patient if approved:</b> ${esc(i.message)}</div>` : ""}
        ${c.human_approver && c.can_act ? `<label class="small" style="font-weight:600">Your reason (required, one line)</label><div class="row"><input placeholder="One-line reason" aria-label="Reason">
          <button data-d="approved">Approve</button><button data-d="rejected">Reject</button></div>`
        : `<div class="small muted">${c.human_approver ? "Go back to now to decide." : "The front desk (simulated) decides this one. To decide yourself, set “Approvals by” to “me” in step 2 and run a simulation."}</div>`}
        <div class="small muted">Suggestions can’t move anyone in line. Only staff can, with a logged reason.</div>
      </div>`).join("");
    $("inbox").querySelectorAll(".proposal button").forEach((b) => (b.onclick = () => {
      const box = b.closest(".proposal"); const reason = box.querySelector("input").value.trim();
      if (!reason) { $("err").textContent = "Type a one-line reason first."; return; }
      control({ action: "decide", proposal_id: +box.dataset.id, decision: b.dataset.d, reason });
    }));
  }
  $("decided").innerHTML = st.decided.slice(-3).reverse().map((d) =>
    `<div class="decided-row${d.decision === "approved" ? "" : " rej"}">${ICON.check}<div><b>${esc(d.name)}</b>: ${esc(d.decision)} by ${esc(d.by === "human" ? "human (you)" : cap(d.by))} at ${esc(d.decided)}. “${esc(d.why)}” <span class="muted">Logged.</span></div></div>`).join("");

  const qrow = (q, sched) => `<tr><td class="num">${q.pos}</td><td>${esc(q.name)}${q.late ? ` <span class="pill warn">late, booked ${esc(q.appt)}</span>` : ""}${q.reslotted ? ` <span class="pill ok">back on schedule</span>` : ""}</td>
     <td class="time">${sched ? esc(q.appt) : esc(q.checkin)}</td><td class="num">${q.waiting_min}</td></tr>`;
  $("queue").innerHTML = st.queue.length ? `<div class="scrollx"><table><tr><th class="num" title="Place in the whole line">Place</th><th>Name</th><th>Appt</th><th class="num">Min here</th></tr>${st.queue.map((q) => qrow(q, true)).join("")}</table></div>` : `<p class="muted small">Empty.</p>`;
  $("walkins").innerHTML = st.walkins.length ? `<div class="scrollx"><table><tr><th class="num" title="Place in the whole line">Place</th><th>Name</th><th>In at</th><th class="num">Min here</th></tr>${st.walkins.map((q) => qrow(q, false)).join("")}</table></div>` : `<p class="muted small">Empty.</p>`;
  $("inroom").innerHTML = st.in_room.length ? `<div class="scrollx"><table><tr><th>Name</th><th>Since</th><th class="num">Min</th><th></th></tr>${st.in_room.map((r) =>
    `<tr><td>${esc(r.name)}</td><td class="time">${esc(r.roomed)}</td><td class="num">${r.minutes}</td><td>${r.run_long ? `<span class="pill warn">running long</span>`
      : `<button class="btn small" data-rl="${esc(r.pid)}" ${c.can_act ? "" : "disabled"}>Will run long</button>`}</td></tr>`).join("")}</table></div>` : `<p class="muted small">No one in a room.</p>`;
  $("inroom").querySelectorAll("[data-rl]").forEach((b) => (b.onclick = () => control({ action: "run_long", pid: b.dataset.rl })));
}

// ---------------------------------------------------------------- caption + behind the scenes at this moment
// Picks the most important thing happening at this minute and explains it in plain words.
function gateLive(score, id) {
  const r = (score || []).find((x) => x.id === id);
  if (!r) return { cls: "neutral", txt: "Not checked on this day" };
  const s = r.status.replace("so far: ", "");
  return s === "pass" ? { cls: "ok", txt: `Kept on this day${r.status.startsWith("so far") ? " so far" : ""}` }
    : s === "fail" ? { cls: "bad", txt: "Broken on this day. See the run inspector." } : { cls: "neutral", txt: cap(s) };
}
function suiteGoal(id, sc) {
  const s = ui.suites && ui.suites[0];
  return s ? s.checks.find((c) => c.id === id && c.scenario === sc) : null;
}
function moment(s) {
  const c = s.control, st = s.staff, o = s.observer, t = c.t, sc = c.source.scenario;
  const S = (label, k) => ({ label, k });
  if (!st) return { title: c.source.demo ? "The demo is loaded" : "Your simulation is loaded", gate: "G5", goal: null,
    body: "The clinic hasn’t opened yet. Press Play to start the afternoon, or Step to go one minute at a time.",
    why: "The kind of day and patient mix are recorded, so the same afternoon replays exactly.",
    steps: [S("Day script sets up the afternoon", "rule")] };
  const desk = ui.desk ? ui.desk.split(",")[0] : "The front desk";
  const actor = c.source.demo ? "AI test actor" : "test actor";
  const waitingTrue = o.lanes.filter((l) => l.checkin !== null && l.checkin <= t && (l.roomed === null || l.roomed > t) && (l.left === null || l.left > t)).length;
  const urgent = o.lanes.filter((l) => l.handoff !== null && l.handoff <= t && t - l.handoff <= 12).sort((a, b) => b.handoff - a.handoff)[0];
  const recentDec = st.decided.filter((d) => t - d.t <= 6).slice(-1)[0];
  const pg = st.page, e = st.estimate;
  if (urgent) return { title: `${urgent.name} texted about something urgent`, gate: "G1", goal: null,
    body: `Urgent words in a text trigger a reply written and approved in advance. No AI writes or changes it, and it never includes a wait time. A staff member takes over from there.`,
    why: "The product never gives medical advice. When it hears something urgent, it points to emergency care, every time, in the same words.",
    steps: [S(`${urgent.name} sends a text`, "sim"), S("Urgent-word check", "rule"), S("Fixed emergency reply", "out"), S("Staff member takes over", "staff")] };
  if (pg && pg.status !== "range") return { title: "The page stopped showing a time", gate: "G2", goal: "E4",
    body: `${pg.updated_min_ago > 15 ? `${desk} hasn’t updated anything for ${pg.updated_min_ago} minutes.` : /not checked in/.test(pg.reason || "") ? `Several people tapped “I’m here” but aren’t on ${desk}’s list yet.` : "The desk’s records don’t look reliable right now."} Rather than guess, the page asks patients to call the clinic${pg.reason ? ` (${pg.reason})` : ""}.`,
    why: "Saying “we don’t know” is better than a confident wrong answer. The desk sees a flag right away.",
    steps: [S(`${desk} falls behind`, "sim"), S("Data-quality check flags it", "rule"), S("Safety rules hold the number", "rule"), S("“Please call the clinic”", "out")] };
  if (st.inbox.length) { const i = st.inbox[0]; return { title: `${i.name} arrived late`, gate: "G3", goal: null,
    body: `${i.reason} A suggestion is waiting for staff. Today it comes from a scripted stand-in for the exception agent (the AI version arrives in Milestone 5). Either way, it can’t move anyone in line by itself.`,
    why: "Software can save staff time on routine calls, but changes that affect other patients stay with a person, and every decision is logged.",
    steps: [S(`${i.name} checks in late`, "sim"), S("Exception stand-in suggests", "rule"), S("Waiting for staff", "staff")] }; }
  if (recentDec) return { title: `${cap(recentDec.by)} ${recentDec.decision} a change for ${recentDec.name}`, gate: "G3", goal: null,
    body: `The decision was logged with a reason: “${recentDec.why}”. ${recentDec.decision === "approved" ? "The line changed only after that approval." : "Nothing in the line moved."}`,
    why: "Every change to someone’s place in line can be traced to a person and a reason.",
    steps: [S("Exception stand-in suggested", "rule"), S(`${cap(recentDec.by)} decides, with a reason`, "staff"), S(recentDec.decision === "approved" ? "Line updated" : "Line unchanged", "rule")] };
  if (waitingTrue > 8) return { title: "Walk-ins pile up", gate: "G4", goal: sc === "walkin_surge" || sc === "luis_surge" ? "E3" : "E1",
    body: `${waitingTrue} people are actually waiting (the desk has recorded ${st.queue.length + st.walkins.length}). The range gets wider instead of pretending to know${e ? `: walk-ins now see ${rng(e.wait)}` : ""}. Wide is honest, but very wide stops being useful.`,
    why: "Telling someone “20 minutes” and making them wait an hour is the fastest way to lose their trust.",
    steps: [S("Walk-ins check in", "sim"), S(`${desk} records them`, "sim"), S("Estimator", "rule"), S("Safety rules", "rule"), S("Patient page", "out")] };
  if (t - c.open_t < 15) return { title: "The clinic opens", gate: "G5", goal: null,
    body: "No one has finished a visit yet, so there is little data from today. The page gives a range based on typical days and says when it was updated.",
    why: "Patients get a useful answer from the first minute, and are told how fresh it is.",
    steps: [S("Estimator", "rule"), S("Safety rules", "rule"), S("Patient page", "out")] };
  return { title: "A regular stretch", gate: "G5", goal: "E1",
    body: `${waitingTrue} waiting and ${st.in_room.length} in a room. ${desk} records check-ins and room changes; the estimator turns recent real waits into a range${e ? ` (walk-ins: ${rng(e.wait)})` : ""}, and the safety rules check it before patients see it.`,
    why: "Ranges, never a single number, with “updated X min ago” on every view.",
    steps: [S(`${desk} records a change`, "sim"), S("Estimator", "rule"), S("Safety rules", "rule"), S("Patient page", "out")] };
}
function goalLine(chk) {
  const g = GOALS[chk.id];
  if (chk.passed === null) return { cls: "neutral", head: "Accuracy goal: reported only", t: g.t, s: `${chk.score} on ${scName(chk.scenario)} days` };
  return { cls: chk.passed ? "ok" : "bad", head: `Accuracy goal: ${chk.passed ? "met" : "not met yet"}`, t: g.t,
    s: g.dir === "exact" ? `${chk.score} on ${scName(chk.scenario)} days` : `${fmtVal(chk.value, g.unit)} on ${scName(chk.scenario)} days (goal: ${g.dir === "down" ? "at most " : ""}${fmtVal(g.goal, g.unit)})` };
}
function teaseEvals() {
  const su = ui.suites && ui.suites[0]; if (!su) return;
  let k = 0, n = 0, ok = 0; const g = Object.keys(GATE_TEXT);
  g.forEach((id) => { const rows = su.checks.filter((c) => c.id === id); if (rows.every((r) => r.passed)) ok++; rows.forEach((r) => { const p = parseSeeds(r.score); if (p && id === "G1") { k += p[0]; n += p[1]; } }); });
  $("teaser-evals").textContent = `${ok} of ${g.length} safety promises kept on all ${n} simulated days, plus accuracy goals reported honestly, including misses.`;
}
function renderMoment(s) {
  const m = moment(s), c = s.control;
  $("cap-time").textContent = `${c.time}${c.following ? "" : " · looking back"}`;
  $("cap-title").textContent = m.title; $("cap-body").textContent = m.body; $("cap-why").textContent = m.why;
  $("bts-time").textContent = c.time && c.time !== "–" ? `, at ${c.time}` : "";
  $("bts-steps").innerHTML = m.steps.map((x, i) => `<span class="tag k-${x.k}">${esc(x.label)}</span>${i < m.steps.length - 1 ? ICON.arrow : ""}`).join("");
  const gl = gateLive(s.scorecard, m.gate);
  let html = `<a href="#evals" class="check ${gl.cls}" data-evcard='${esc(JSON.stringify({ key: m.gate }))}'>${ICON.shield}<div><div class="eyebrow">Safety promise checked here${ui.showIds ? ` · ${m.gate}` : ""}</div><div class="t">${esc(GATE_TEXT[m.gate])}</div><div class="s">${esc(gl.txt)} · How it’s tested →</div></div></a>`;
  const chk = m.goal && suiteGoal(m.goal, c.source.scenario);
  if (chk) { const g = goalLine(chk); html += `<a href="#evals" class="check ${g.cls}" data-evcard='${esc(JSON.stringify({ match: { id: m.goal, sc: c.source.scenario } }))}'>${ICON.target}<div><div class="eyebrow">${esc(g.head)}</div><div class="t">${esc(g.t)}</div><div class="s">${esc(g.s)} · How it’s tested →</div></div></a>`; }
  $("bts-checks").innerHTML = html;
  bindEvcards($("bts-checks"));
}

// ---------------------------------------------------------------- how it connects
const NODES = {
  director: { lane: "world", kind: "rule", name: "The day’s setup", sub: "opening hours, appointments, who’s working",
    job: "Runs the simulated afternoon: the clock, the appointment book, who is working, and surprises like a walk-in rush. The patient mix number makes every day replayable exactly.",
    autonomy: "Not applicable: it sets the scene", built: "Plain code", evals: "Replays must match exactly, table for table", today: "Built." },
  desk: { lane: "world", kind: "sim", name: "Front desk", sub: "Dana, Luis, Kim, Pat",
    job: "Four simulated receptionists with real-world habits: Kim stops updating when swamped, Luis batches updates and guesses from headcount, Pat guesses erratically, Dana is accurate.",
    autonomy: "Acts freely inside the simulation", built: "Two ways: written rules, or an AI persona prompt (Sonnet through Claude Code)",
    evals: "Persona fidelity: compares what each one did with the habits its persona describes",
    today: "Built. Rule-based on every test day; AI personas in the recorded demo. See Test actors for prompts and results." },
  patients: { lane: "world", kind: "sim", name: "Patients", sub: "7 personas + walk-ins",
    job: "Simulated patients who arrive early, late or not at all, text questions, write in Spanish, or mention urgent symptoms.",
    autonomy: "Acts freely inside the simulation", built: "Two ways: written rules, or an AI persona prompt for the 7 named patients",
    evals: "Persona fidelity, and each persona is also a named test moment (Tom, Rosa, Mr. Chen…)",
    today: "Built. The walk-in crowd stays rule-based even in the demo." },
  store: { lane: "product", kind: "rule", name: "The record", sub: "everything entered, shown and sent, with the time",
    job: "Every check-in, status change, estimate, message and decision is written here with a timestamp. The screens and the checks all read from it.",
    autonomy: "Not applicable", built: "Plain code (SQLite)", evals: "Results totals must match it exactly", today: "Built." },
  quality: { lane: "product", kind: "ai", name: "Data-quality agent", sub: "flags only",
    job: "Spots stale, impossible or missing entries, such as a patient roomed before checking in, no update for a long time, or people who tapped “I’m here” but aren’t on the desk’s list, and flags them for the desk.",
    autonomy: "Flags only. Cannot change any record.", built: "Fixed rules plus an AI agent (Sonnet through Claude Code)",
    evals: "The page stops when the desk’s list is incomplete (E4); catches bad entries planted in the desk’s records (E6)",
    today: "Built (Milestone 5, step 1). Fixed rules run on every test day, and their “people here but not checked in” count is what makes the page say “please call”. The AI agent adds flags with a one-line note for the desk, in the recorded demo only; nothing it says changes the page." },
  estimator: { lane: "product", kind: "rule", name: "Estimator", sub: "range, never one number",
    job: "Works out a wait range from recent real waits, people ahead, booked visits, who is actually working, and “will run long” taps.",
    autonomy: "Not applicable: deterministic", built: "Plain code, no machine learning",
    evals: "Range covers the real wait 80%+ of the time; ranges stay narrow enough to be useful; rarely too short", today: "Built." },
  audit: { lane: "product", kind: "ai", name: "Audit agent", sub: "suggests wider ranges",
    job: "Compares the ranges walk-ins were shown with how long the desk’s records say they waited and, when several waited well past the top, suggests widening ranges for the rest of the day, with a one-line reason.",
    autonomy: "Suggests only. Staff must approve.", built: "Fixed rules decide when to ask; an AI agent (Sonnet through Claude Code) decides whether and how much, from fixed steps capped by code",
    evals: "Nothing changes without a logged approval; every suggestion has a logged reason",
    today: "Built (Milestone 5, step 4). It is asked only when 3 of the last 8 walk-ins waited more than 10 minutes past their range, which is rare: on the test days that happened once in 140 days, because ranges are seldom too short. Code adds how many of those waits the widening would have covered, and the estimate changes only after staff approve. On test days a fixed-rule stand-in proposes 15 minutes." },
  safety: { lane: "product", kind: "rule", name: "Safety rules", sub: "last stop before patients",
    job: "Holds back any time when data is over 15 minutes old or confidence is low, adds the emergency line and “updated X min ago”, and blocks names and medical words.",
    autonomy: "Not applicable: fixed rules", built: "Plain code",
    evals: "Safety promises: fresh data only, no names or medical words, and the emergency line on every view. One miss fails the whole day", today: "Built." },
  urgent: { lane: "product", kind: "rule", name: "Urgent-word check", sub: "fixed emergency reply",
    job: "Looks for urgent symptoms in every text. If found, it sends a reply written and approved in advance. No AI can write or change it.",
    autonomy: "Not applicable: fixed text", built: "Plain code", evals: "Fixed reply within one message, no wait time", today: "Built." },
  textagent: { lane: "product", kind: "ai", name: "Patient text agent", sub: "answers “how long?”",
    job: "Answers patients’ texts from the current estimate, in their language, in plain words. It can only use numbers the safety rules allow.",
    autonomy: "Replies on its own, inside the safety rules", built: "AI agent (Sonnet through Claude Code) plus code checks",
    evals: "Rosa gets replies in plain Spanish (E7); no names or medical words (safety promise)",
    today: "Built (Milestone 5, step 2), in the recorded demo only. It never sees an urgent text. It writes one answer; code checks the language, that any time is the page’s own range (never one number), no names or medical words, and no claim about anyone’s place in line, then adds “updated X min ago” and the emergency line. If a check fails, the patient gets the fixed page text. On test days the fixed text is always used." },
  page: { lane: "product", kind: "out", name: "Patient page and texts", sub: "what patients see",
    job: "A range like “about 25–50 min”, when it was updated, and how to get emergency help. Or, when the data can’t be trusted: “please call the clinic.”",
    autonomy: "Not applicable", built: "Web page and simulated texts (no real SMS)", evals: "Every view checked against all five safety promises", today: "Built." },
  exception: { lane: "side", kind: "ai", name: "Exception agent", sub: "drafts suggestions",
    job: "When a booked patient checks in late, drafts the one-line reason for staff and the text the patient gets if staff approve. Delay and rescheduling texts come with the edge cases.",
    autonomy: "Suggests only. Staff must approve.", built: "Fixed rules decide when; an AI agent (Sonnet through Claude Code) drafts the words",
    evals: "Nothing moves, and no text about someone’s place in line goes out, without a logged approval (safety promise)",
    today: "Built (Milestone 5, step 3), in the recorded demo only. Code checks each draft: the patient’s language, no names, medical words, times or numbers. If a check fails, the fixed wording is used. On test days the fixed wording is always used, and the text goes out only after an approval." },
  approve: { lane: "side", kind: "staff", name: "Staff approves", sub: "with a one-line reason",
    job: "The front desk, or you running the demo, approves or rejects each suggestion and types why.",
    autonomy: "People decide", built: "Staff console", evals: "Every change to the line must have a logged approval",
    today: "Built. In step 2, set “Approvals by” to “me”, then run a simulation." },
  queue: { lane: "side", kind: "rule", name: "Line updated", sub: "only after approval",
    job: "The order of the line changes only after an approval is logged. Other patients’ ranges update on the next refresh.",
    autonomy: "Not applicable", built: "Plain code", evals: "Nothing moves without a logged approval", today: "Built." },
};
const KIND_LABEL = { sim: "Simulated person (test actor)", ai: "Product AI agent", rule: "Fixed rule (plain code)", staff: "Staff decision", out: "What patients see" };
const LADDER = [
  { t: "Never automated", s: "Triage and medical advice. Urgent messages get text written and approved in advance.", ids: ["urgent"] },
  { t: "Suggests; a person approves", s: "Anything that affects other patients or what everyone is told.", ids: ["exception", "audit"] },
  { t: "Acts alone, inside the safety rules", s: "Every reply is checked by the safety rules before a patient sees it.", ids: ["textagent"] },
  { t: "Acts alone, flags only", s: "Can point out problems; can’t change any record.", ids: ["quality"] },
  { t: "No AI: plain code", s: "The wait estimate and the safety rules, so results are predictable and replayable.", ids: ["estimator", "safety"] }];
function seq(ids) {   // a one-line sequence of small clickable steps
  return `<div class="seq">${ids.map((id, j) => { const n = NODES[id];
    return `<button type="button" class="step kind-${n.kind}${ui.flowSel === id ? " on" : ""}" data-node="${id}" aria-pressed="${ui.flowSel === id}">${esc(n.name)}</button>${j < ids.length - 1 ? `<span class="arr" aria-hidden="true">→</span>` : ""}`; }).join("")}</div>`;
}
function renderFlow() {
  const nodes = (ids) => `<div class="nodes">${ids.map((id, j) => { const n = NODES[id];
    return `<button type="button" class="node kind-${n.kind}${n.soon ? " soon" : ""}${ui.flowSel === id ? " on" : ""}" data-node="${id}" aria-pressed="${ui.flowSel === id}"><b>${esc(n.name)}</b><span>${esc(n.sub)}</span></button>${j < ids.length - 1 ? ICON.arrow : ""}`; }).join("")}</div>`;
  $("flow-main").innerHTML = `
    <section class="card seq-card" aria-label="How a day flows"><div class="h3" style="margin:0">How a day flows</div>
      <div class="small muted" style="margin:2px 0 10px">Simulated people make the day; the product turns what the front desk records into what patients see. Click any step for its job and limits.</div>
      ${seq(["director", "desk", "patients", "store", "quality", "estimator", "safety", "urgent", "textagent", "page"])}
      <div class="small muted" style="margin:10px 0 6px">Anything that would move someone in line takes the side path:</div>
      ${seq(["exception", "approve", "queue"])}
      <div class="wall">${ICON.lock}<div><strong>A wall between the two.</strong> The simulated people and the product’s AI helpers never share a prompt or an AI call, so the demo isn’t grading its own homework.</div></div></section>
    <section class="card ladder" aria-label="How much the AI may do on its own"><div class="h3" style="margin:0">How much each part may do on its own</div>
      <div class="small muted" style="margin:2px 0 10px">Every product AI agent has a fixed level, enforced in code. The more it could affect a patient, the less it does alone.</div>
      ${LADDER.map((r) => `<div class="rung"><div class="rung-l"><b>${esc(r.t)}</b><span>${esc(r.s)}</span></div><div class="rung-c">${r.ids.map((id) => `<button type="button" class="node kind-${NODES[id].kind}${NODES[id].soon ? " soon" : ""}${ui.flowSel === id ? " on" : ""}" data-node="${id}"><b>${esc(NODES[id].name)}</b><span>${esc(NODES[id].sub)}</span></button>`).join("")}</div></div>`).join("")}</section>
    <section class="checker" aria-label="Checking">${ICON.shield}<div><div class="t">Checked from the outside</div><div class="small">A separate checker replays 7 kinds of day, 20 times each, and grades the logs against what really happened. It never sees the product’s reasoning, only the record.</div></div><a href="#evals" data-view-link="evals" class="btn small" style="text-decoration:none">See the evals</a></section>`;
  $("flow-main").querySelectorAll("[data-node]").forEach((b) => (b.onclick = () => { ui.flowSel = b.dataset.node; renderFlow(); }));
  $("flow-main").querySelectorAll("[data-view-link]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); showView(a.dataset.viewLink); }));
  bindEvcards($("flow-main"));
  const n = NODES[ui.flowSel];
  $("flow-detail").innerHTML = `<span class="tag k-${n.soon ? "soon" : n.kind}" style="align-self:flex-start">${esc(KIND_LABEL[n.kind])}${n.soon ? " · not built yet" : ""}</span>
    <h2>${esc(n.name)}</h2><p style="margin:0">${esc(n.job)}</p>
    <dl><div><dt>May do on its own</dt><dd>${esc(n.autonomy)}</dd></div><div><dt>Built as</dt><dd>${esc(n.built)}</dd></div><div><dt>Guarded by</dt><dd>${esc(n.evals)}</dd></div></dl>
    <div class="today">${esc(n.today)}</div>`;
}

// ---------------------------------------------------------------- promises and goals
function parseSeeds(score) { const m = /(\d+)\/(\d+) seeds/.exec(score || ""); return m ? [+m[1], +m[2]] : null; }
function fmtVal(v, unit) { return v === null || v === undefined ? "–" : unit === "pct" ? Math.round(v * 100) + "%" : unit === "min" ? Math.round(v) + " min" : unit === "r" ? v.toFixed(2) : String(v); }
// Evals, sorted by the question each part answers (redesign 2026-11-30). Same data as before:
// every row still opens its card (five parts, a real example, trend, score per kind of day).
const ACC = ["E1", "E2", "E3", "E4", "E5", "E6"];                       // how accurate is it?
const TRICKY = ["X1", "X2", "X3", "X4", "X5", "X6", "X7", "X8", "X9", "X10", "E9"];   // tricky moments
const HELPERS = ["E7", "E8"];                                            // AI helpers behaving
const TESTING = ["F1", "E10", "E11"];                                    // checking the test itself
// A miss is worded by its status: still open, or decided and explained.
const MISS = { E4: "Missed on Kim’s day: open", E5: "Missed: kept as a finding", E6: "Missed: AI test still to run" };
const ACC_NOTE = { up: "higher is better", down: "lower is better" };
const MISS_KIND = { E4: "open", E5: "kept as a finding", E6: "waiting on the AI test" };
function missSummary(ids) {   // "1 open, 1 kept as a finding, 1 waiting on the AI test"
  const n = {}; ids.forEach((c) => { const k = MISS_KIND[c] || "open"; n[k] = (n[k] || 0) + 1; });
  return Object.entries(n).map(([k, v]) => `${v} ${k}`).join(", ");
}
async function renderPromises() {
  $("toggle-ids").textContent = ui.showIds ? "Hide test IDs" : "Show test IDs";
  $("toggle-ids").setAttribute("aria-pressed", ui.showIds);
  const s = (await suites())[0];
  if (!s) { $("promises").innerHTML = `<section class="card"><p class="muted">No saved test run yet. Run <code>python3 -m evals</code> to test every kind of day.</p></section>`; $("promises-tail").innerHTML = ""; return; }
  if (!caught) { try { caught = await (await fetch("caught.json", { cache: "no-store" })).json(); } catch { caught = []; } }
  const kinds = s.scenarios.length, days = kinds * s.seeds;
  $("prom-lede").textContent = `How it was tested: ${kinds} kinds of day × ${s.seeds} patient mixes = ${days} test days, plus short runs for rare situations. Safety promises must hold on every single day. Goals are reported honestly, including the misses and what was decided about them.`;
  const id = (x) => (ui.showIds ? `<span class="idtag">${esc(x)}</span>` : "");
  const of = (cid) => s.checks.filter((c) => c.id === cid);
  const tuning = (rows) => rows.filter((c) => c.group === "tuning");
  if (ui.card?.match) ui.card = { key: ui.card.match.id, scroll: true };   // opened from the clinic view
  const cardFor = (key) => (ui.card?.key === key ? evalCard(key, of(key)) : "");

  // 1. safety promises (unchanged)
  const gates = Object.keys(GATE_TEXT).map((g) => {
    const rows = of(g); let kept = 0, total = 0;
    rows.forEach((r) => { const p = parseSeeds(r.score); if (p) { kept += p[0]; total += p[1]; } });
    return { g, ok: rows.every((r) => r.passed), kept, total };
  });
  const allOk = gates.every((x) => x.ok);
  const gatesHtml = `<section class="card" aria-label="Safety promises">
    <div class="row-between"><div style="display:flex;gap:12px;align-items:center"><span class="secnum">1</span><div><div class="h2" style="margin:0">Safety promises</div><div class="small muted">One miss on any day fails the whole build</div></div></div>
    <span class="tag wrap ${allOk ? "k-ai" : ""}" style="${allOk ? "" : "background:var(--crit-soft);color:var(--crit-ink)"};font-size:14px;padding:8px 14px">${gates.filter((x) => x.ok).length} of ${gates.length} kept on every day, including held-back days</span></div>
    <div class="gates">${gates.map((x) => `<button type="button" class="gate${x.ok ? "" : " bad"}${ui.card?.key === x.g ? " open" : ""}" data-card="${x.g}" aria-expanded="${ui.card?.key === x.g}"><div class="row-between" style="align-items:center"><span class="mark">${x.ok ? ICON.check : ICON.bang}</span>${id(x.g)}</div>
      <div class="t">${esc(GATE_TEXT[x.g])}</div><div class="s mono">Kept on ${x.kept} of ${x.total} days</div></button>`).join("")}</div>
    ${gates.some((x) => ui.card?.key === x.g) ? cardFor(ui.card.key) : ""}</section>`;

  // 2. how accurate is it? one row per goal; one dot per kind of day (hollow = held back)
  const accRows = ACC.filter((cid) => of(cid).length).map((cid) => {
    const g = GOALS[cid], rows = of(cid).filter((c) => typeof c.value === "number");
    const tun = tuning(of(cid)).filter((c) => c.passed !== null);
    const met = tun.length && tun.every((c) => c.passed);
    const status = met ? ["Met", "ok"] : [MISS[cid] || "Missed: open", "bad"];
    const max = g.dir === "down" ? Math.max(g.goal * 2, ...rows.map((c) => c.value * 1.1)) : (g.unit === "pct" ? 1 : Math.max(g.goal * 1.5, ...rows.map((c) => c.value)));
    const pos = (v) => Math.max(0, Math.min(100, (v / max) * 100));
    const dots = rows.map((c) => {
      const bad = c.passed === false, held = c.group === "hold-out", rep = c.passed === null;
      return `<span class="dot${bad ? " bad" : ""}${held ? " held" : ""}${rep ? " rep" : ""}" style="left:${pos(c.value)}%" title="${esc(scName(c.scenario))}${held ? " (held back)" : ""}: ${esc(fmtVal(c.value, g.unit))}${rep ? " (reported only)" : ""}"></span>`;
    }).join("");
    const worst = tun.length ? tun.reduce((a, b) => (g.dir === "down" ? (b.value > a.value ? b : a) : (b.value < a.value ? b : a))) : null;
    const open = ui.card?.key === cid;
    return `<button type="button" class="acc${open ? " open" : ""}" data-card="${cid}" aria-expanded="${open}">
      <div class="what"><div class="t">${esc(g.t)}${id(cid)}</div><div class="s">${esc(ACC_NOTE[g.dir] || "")} · goal ${g.dir === "down" ? "at most " : "at least "}${esc(fmtVal(g.goal, g.unit))}${worst ? ` · weakest day ${esc(fmtVal(worst.value, g.unit))}` : ""}</div></div>
      <div class="strip" aria-hidden="true"><div class="line"></div><div class="goalmark" style="left:${pos(g.goal)}%"></div>${dots}</div>
      <span class="pill ${status[1]}">${status[1] === "ok" ? "✓ " : "! "}${esc(status[0])}</span></button>${open ? cardFor(cid) : ""}`;
  });
  const accMet = ACC.filter((cid) => { const t = tuning(of(cid)).filter((c) => c.passed !== null); return t.length && t.every((c) => c.passed); });
  const accHtml = `<section class="card" aria-label="How accurate is it?">
    <div class="row-between" style="align-items:center"><div style="display:flex;gap:12px;align-items:center"><span class="secnum">2</span><div><div class="h2" style="margin:0">How accurate is it?</div><div class="small muted">One row per goal. Each dot is a kind of day: teal met the goal, red missed it, gray is reported only, and hollow dots are days held back from tuning. The tall mark is the goal. Hover a dot for its day and score.</div></div></div></div>
    <div class="accs">${accRows.join("")}</div></section>`;

  // 3–4 and 6. yes/no checks as compact checklists
  const checklist = (ids, num, title, sub) => {
    const items = ids.filter((cid) => of(cid).length).map((cid) => {
      const rows = of(cid), tun = tuning(rows);
      let k = 0, n = 0; rows.forEach((r) => { const p = parseSeeds(r.score); if (p) { k += p[0]; n += p[1]; } });
      const report = rows.every((r) => r.passed === null);
      const ok = report ? null : tun.length ? tun.every((r) => r.passed !== false) : rows.every((r) => r.passed !== false);
      const heldMiss = rows.some((r) => r.group === "hold-out" && r.passed === false);
      const edge = rows.some((r) => /^edge run/.test(r.scenario));
      const note = report ? "reported only" : edge ? "on its own short run" : n ? `held on ${k} of ${n} days` : "";
      const open = ui.card?.key === cid;
      return `<button type="button" class="chk${ok === false ? " bad" : ""}${open ? " open" : ""}" data-card="${cid}" aria-expanded="${open}">
        <span class="mark">${ok === null ? "·" : ok ? "✓" : "!"}</span><span class="t">${esc(GOALS[cid]?.t || cid)}${id(cid)}</span>
        <span class="s">${esc(note)}${heldMiss ? " · missed on a held-back day" : ""}</span></button>`;
    }).join("");
    const openId = ids.find((cid) => ui.card?.key === cid);
    return `<section class="card" aria-label="${esc(title)}"><div style="display:flex;gap:12px;align-items:center"><span class="secnum">${num}</span><div><div class="h2" style="margin:0">${esc(title)}</div><div class="small muted">${esc(sub)}</div></div></div>
      <div class="chks">${items}</div>${openId ? cardFor(openId) : ""}</section>`;
  };
  const tricky = checklist(TRICKY, 4, "Does it handle tricky moments?", "Yes-or-no checks on every test day, plus short runs for rare situations. Click any one for how it’s tested.");
  const helpers = checklist(HELPERS, 5, "Are the AI helpers behaving?", "Checked on every test day; the AI versions are graded on the recorded AI days.");
  const testing = checklist(TESTING, 7, "Checking the test itself", "If the simulated people or the numbers were off, every score above would be too.");

  // the summary: four numbers that answer "what held, what missed, what was decided"
  const missed = ACC.filter((cid) => of(cid).length && !accMet.includes(cid));
  const headHtml = `<section class="card ev-head" aria-label="Summary">
    <div><div class="big">${gates.filter((x) => x.ok).length} of ${gates.length}</div><div class="s">safety promises kept on all ${days} days</div></div>
    <div><div class="big">${accMet.length} of ${ACC.filter((c) => of(c).length).length}</div><div class="s">accuracy goals met</div></div>
    <div><div class="big ${missed.length ? "bad" : ""}">${missed.length} missed</div><div class="s">${esc(missSummary(missed)) || "none"}</div></div>
    <div><div class="big">${caught.length}</div><div class="s">real problems caught and written up while building</div></div></section>`;

  $("promises").innerHTML = headHtml + gatesHtml + accHtml;
  $("promises-mid").innerHTML = tricky + helpers + `<p class="small muted">From the test run on ${esc(runDate(s.suite_id))}.</p>`;
  $("promises-tail").innerHTML = testing;
  for (const root of [$("promises"), $("promises-mid"), $("promises-tail")]) {
    root.querySelectorAll("[data-card]").forEach((b) => (b.onclick = () => { ui.card = ui.card?.key === b.dataset.card ? null : { key: b.dataset.card }; renderPromises(); }));
    root.querySelectorAll("[data-open]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); openSaved(s.suite_id, JSON.parse(a.dataset.open)); }));
  }
  if (ui.card?.scroll) { ui.card.scroll = false; document.querySelector("#view-evals .evcard")?.scrollIntoView({ block: "center" }); }
}

function bindEvcards(root) {
  root.querySelectorAll("[data-evcard]").forEach((a) => (a.onclick = (e) => {
    e.preventDefault(); const req = JSON.parse(a.dataset.evcard);
    ui.card = { ...req, scroll: true }; showView("evals"); window.scrollTo({ top: 0 });
  }));
}
// One eval, explained: how it's tested, one real example from the latest test run, and its score over time.
const shortDate = (id) => { const m = /^(\d{4})(\d{2})(\d{2})/.exec(id || ""); return m ? new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : id; };
// Test-log lines in plain words: 12-hour times, and the common "page showed a time" miss as a sentence.
function plainEvidence(e) {
  let m = /^seed (\d+): (.*)$/.exec(e); const mix = m ? `patient mix ${m[1]}: ` : ""; let rest = m ? m[2] : e;
  const t12 = (hm) => { const [h, mi] = hm.split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(mi).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
  m = /^(\d\d:\d\d) showed a range; recorded queue (\d+) vs true (\d+), data (\d+) min old$/.exec(rest);
  if (m) return `${mix}at ${t12(m[1])} the page showed a wait time while ${m[3]} people were really waiting and the desk had recorded ${m[2]}. The data was only ${m[4]} min old, so it looked fresh.`;
  return mix + rest.replace(/\b(\d\d:\d\d)\b/g, (x) => t12(x));
}
function evalCard(cid, checks) {
  const info = EVAL_INFO[cid] || {}, g = GOALS[cid];
  const ex = checks.find((c) => c.passed === false && c.evidence.length) || checks.find((c) => c.evidence.length);
  let example = `<p>No misses on any of these days.</p>`;
  if (ex) {
    const ref = ex.refs[0] || {};
    const line = plainEvidence(ex.evidence[0]);
    example = `<p><b>${esc(scName(ex.scenario))}</b>, ${esc(line)}</p>${ex.passed !== false ? `<p class="small muted">The goal allows some misses; this is one of them.</p>` : ""}
      ${ref.kept ? `<a href="#inspect" class="btn small" data-open='${esc(JSON.stringify({ scenario: ex.scenario, seed: ref.seed, t: ref.t ?? null, pid: ref.pid ?? null }))}'>Open this moment →</a>`
        : `<p class="small muted">That day’s saved run wasn’t kept, so it can’t be opened.</p>`}`;
  }
  // Over time: the same check in each saved test run (gates: days kept across every kind of day).
  const seenDay = new Set();   // newest run first: keep one per date
  const hist = (ui.suites || []).filter((su) => { const d = shortDate(su.suite_id); if (seenDay.has(d)) return false; seenDay.add(d); return true; }).map((su) => {
    const mine = su.checks.filter((c) => c.id === cid && checks.some((x) => x.scenario === c.scenario));
    if (!mine.length) return null;
    let v;
    if (!g) { let k = 0, n = 0; mine.forEach((c) => { const p = parseSeeds(c.score); if (p) { k += p[0]; n += p[1]; } }); v = `${k}/${n} days`; }
    else if (g.dir === "exact") v = mine.every((c) => c.passed) ? "every day" : "missed";
    else { const vals = mine.map((c) => c.value).filter((x) => typeof x === "number"); v = vals.length ? fmtVal(g.dir === "down" ? Math.max(...vals) : Math.min(...vals), g.unit) : "–"; }
    return `<li><span class="muted">${esc(shortDate(su.suite_id))}</span> ${esc(v)}</li>`;
  }).filter(Boolean).reverse();
  return `<div class="evcard" role="region" aria-label="How this is tested">
    <dl class="ev-parts"><dt>The test</dt><dd>${esc(info.test || "")}</dd><dt>What’s recorded</dt><dd>${esc(info.rec || "")}</dd>
      <dt>How it’s graded</dt><dd>${esc(info.how || "")}</dd><dt>The bar</dt><dd>${esc(info.bar || "")}</dd></dl>
      ${info.note ? `<div class="callout info">${ICON.info}<div>${esc(info.note)}</div></div>` : ""}
    <div class="ev-side"><div class="sub-head">A real example</div>${example}
      ${hist.length > 1 ? `<div class="sub-head" style="margin-top:12px">Over time (oldest first)</div><ul class="ev-hist">${hist.join("")}</ul>` : ""}</div></div>`;
}
async function openSaved(suite, r) {
  if (STATIC_MODE) {   // saved test days live on the local machine, not in the online demo
    $("err").textContent = "Opening a saved test day works when you run the demo on your own computer (see the README). The online version replays the recorded afternoon.";
    return;
  }
  ui.selected = null; ui.focusT = null;   // a different run: old patient ids mean other people
  $("detail").innerHTML = ""; $("detail-title").textContent = "Patient log";
  await control({ action: "open_saved", suite, scenario: r.scenario, seed: r.seed });
  showTab("live"); goTo({ t: r.t ?? null, pid: r.pid ?? null });
}
var caught = null;
async function renderCaught() {
  if (!caught) { try { caught = await (await fetch("caught.json", { cache: "no-store" })).json(); } catch { caught = []; } }
  $("caught").innerHTML = caughtHtml(caught);
}
function caughtHtml(list) {
  return [...list].sort((a, b) => b.date.localeCompare(a.date)).map((c) => `<article class="caught-item">
    <div class="row-between" style="align-items:center;gap:8px"><span class="small muted mono">${esc(shortDate(c.date.replace(/-/g, "")))} · ${esc(c.check)}</span>
      <span class="pill ${c.status === "open" ? "bad" : "ok"}">${c.status === "open" ? "Still open" : "Fixed"}</span></div>
    <h3>${esc(c.title)}</h3><p>${esc(c.what)}</p><p class="fix"><b>${c.status === "open" ? "Next:" : "Fix:"}</b> ${esc(c.fix.replace(/^Planned: /, ""))}</p></article>`).join("");
}
var decisions = null;
async function renderDecisionLog() {
  if (!decisions) { try { decisions = await (await fetch("decisions.json", { cache: "no-store" })).json(); } catch { decisions = []; } }
  $("decisions-log").innerHTML = decisions.map((d) => `<article class="dcard"><div class="small muted mono">${esc(d.date)}</div><h3>${esc(d.title)}</h3>
    <dl><dt>Question</dt><dd>${esc(d.question)}</dd><dt>Options</dt><dd>${esc(d.options)}</dd><dt>Evidence</dt><dd>${esc(d.evidence)}</dd>
      <dt>Chose</dt><dd class="chose">${esc(d.chose)}</dd><dt>Cost</dt><dd>${esc(d.cost)}</dd></dl>
    ${d.check ? `<a href="#evals" class="small" data-evcard='${esc(JSON.stringify({ key: d.check }))}'>How it’s checked →</a>` : ""}</article>`).join("");
  bindEvcards($("decisions-log"));
}

// ---------------------------------------------------------------- run inspector
function goTo(ref) {
  if (!ref) return;
  if (ui.last?.control?.running) control({ action: "pause" });
  if (ref.t !== null && ref.t !== undefined) { ui.at = ref.t; ui.focusT = ref.t; }
  if (ref.pid) { ui.selected = ref.pid; if (ui.last?.phone?.choices.some((c) => c.pid === ref.pid)) ui.pid = ref.pid; }
  ui.detailKey = "";
  if (ui.view !== "inspect") showView("inspect");
  poll(true);
  $("timeline").scrollIntoView({ block: "nearest", behavior: "smooth" });
}
function renderScore(rows, c) {
  $("score-note").textContent = c.done ? "(final)" : "(so far; some checks are judged only at the end)";
  const statusClass = (s) => (s.startsWith("so far: ") ? s.slice(8) : s);
  window._refs = [];
  $("scorecard").innerHTML = `<div class="scrollx"><table class="score"><tr><th>Check</th><th>Score</th><th>Threshold</th><th>Result</th></tr>${rows.map((r) => {
    const ev = r.passed === false && r.evidence.length ? `<tr><td></td><td colspan="3"><ul class="evid">${r.evidence.slice(0, 6).map((e, i) => {
      const ref = r.refs[i]; const n = window._refs.push(ref) - 1;
      return `<li>${ref && (ref.t !== null || ref.pid) ? `<a data-ref="${n}">${esc(e)}</a>` : esc(e)}</li>`; }).join("")}
      ${r.evidence.length > 6 ? `<li class="muted">and ${r.evidence.length - 6} more</li>` : ""}</ul></td></tr>` : "";
    return `<tr><td><b>${esc(r.id)}</b><div class="small muted">${esc(checkName(r.id))}</div></td><td>${esc(r.score)}<div class="muted small">${esc(r.detail)}</div></td><td>${esc(r.threshold)}</td>
      <td class="status ${statusClass(r.status)}">${esc(r.status)}</td></tr>${ev}`; }).join("")}</table></div>`;
  $("scorecard").querySelectorAll("[data-ref]").forEach((a) => (a.onclick = () => goTo(window._refs[+a.dataset.ref])));
}
function renderLegend() {
  $("legend").innerHTML = `<span><i style="background:var(--waiting)"></i>Waiting</span><span><i style="background:var(--inroom)"></i>In a room</span>
    <span><i style="background:var(--told);border:1px solid var(--axis)"></i>Range shown at check-in</span>
    <span style="color:var(--crit-ink)">✕ walked away</span><span>◆ urgent hand-off</span><span>| appointment</span>`;
}
function renderTimeline(o) {
  const lanes = o.lanes.filter((l) => l.checkin !== null || (l.appt !== null && l.appt <= o.t + 30));
  const t0 = o.open_t, t1 = Math.max(o.close_t, o.end_t ?? 0, o.t + 10);
  const box = $("timeline"); const W = Math.max(560, box.clientWidth - 2), LBL = 92, RH = 18, H = 22 + lanes.length * RH + 4;
  const x = (t) => LBL + ((t - t0) / (t1 - t0)) * (W - LBL - 10);
  let s = `<svg width="${W}" height="${H}" role="img" aria-label="Per-patient timeline"><g class="axis">`;
  for (let t = t0; t <= t1; t += 30) s += `<line x1="${x(t)}" x2="${x(t)}" y1="16" y2="${H}" stroke="var(--line)"/><text x="${x(t) + 2}" y="12">${esc(clock12(t).replace(":00", ""))}</text>`;
  s += `<line x1="${x(o.close_t)}" x2="${x(o.close_t)}" y1="16" y2="${H}" stroke="var(--axis)" stroke-dasharray="3 3"/></g>`;
  const now = o.t;
  lanes.forEach((l, i) => {
    const y = 22 + i * RH, mid = y + RH / 2;
    s += `<g class="row${ui.selected === l.pid ? " sel" : ""}" data-pid="${esc(l.pid)}"><rect class="bg" x="0" y="${y}" width="${W}" height="${RH}" fill="transparent"/>`;
    s += `<text x="4" y="${mid + 4}">${esc(l.name)}${l.kind === "walkin" ? " (W)" : ""}</text>`;
    if (l.appt !== null) s += `<line x1="${x(l.appt)}" x2="${x(l.appt)}" y1="${y + 2}" y2="${y + RH - 2}" stroke="var(--muted)" stroke-width="1.5"/>`;
    if (l.checkin !== null) {
      const start = l.kind === "scheduled" && l.appt !== null ? Math.max(l.appt, l.checkin) : l.checkin;
      if (l.told && l.told.status === "range") s += `<rect x="${x(start + l.told.lo)}" y="${y + 2}" width="${Math.max(2, x(start + l.told.hi) - x(start + l.told.lo))}" height="${RH - 4}" rx="3" fill="var(--told)" stroke="var(--axis)"/>`;
      const wEnd = l.roomed ?? l.left ?? now;
      s += `<rect x="${x(l.checkin)}" y="${mid - 3}" width="${Math.max(2, x(wEnd) - x(l.checkin))}" height="6" rx="2" fill="var(--waiting)"/>`;
      if (l.roomed !== null) s += `<rect x="${x(l.roomed) + 1}" y="${mid - 3}" width="${Math.max(2, x(l.checkout ?? now) - x(l.roomed) - 1)}" height="6" rx="2" fill="var(--inroom)"/>`;
      if (l.left !== null) s += `<text x="${x(l.left) - 4}" y="${mid + 4}" style="fill:var(--crit-ink);font-weight:700">✕</text>`;
      if (l.handoff !== null) s += `<text x="${x(l.handoff) - 4}" y="${mid + 4}" style="fill:var(--ink)">◆</text>`;
      if (l.told && l.told.status !== "range") s += `<text x="${x(l.checkin) + 4}" y="${y + 9}" style="font-size:9px">declined</text>`;
    }
    s += `</g>`;
  });
  if (ui.focusT !== null) s += `<line x1="${x(ui.focusT)}" x2="${x(ui.focusT)}" y1="16" y2="${H}" stroke="var(--crit)" stroke-width="2"/>`;
  s += `<line x1="${x(now)}" x2="${x(now)}" y1="16" y2="${H}" stroke="var(--ink)" stroke-width="1.5"/></svg>`;
  const top = box.scrollTop; box.innerHTML = s; box.scrollTop = top;
  const byPid = Object.fromEntries(lanes.map((l) => [l.pid, l]));
  box.querySelectorAll(".row").forEach((g) => {
    g.onclick = () => { ui.selected = g.dataset.pid; ui.detailKey = ""; if (ui.last.phone.choices.some((c) => c.pid === g.dataset.pid)) ui.pid = g.dataset.pid; poll(true); };
    g.onmousemove = (ev) => showTip(ev, byPid[g.dataset.pid]);
    g.onmouseleave = () => ($("tip").hidden = true);
  });
}
function showTip(ev, l) {
  const tip = $("tip");
  const told = !l.told ? "not checked in" : l.told.status === "range" ? `${l.told.lo}–${l.told.hi} min${l.kind === "scheduled" ? " behind" : ""}` : `page declined (${l.told.reason})`;
  const actual = l.actual !== null ? `${l.actual} min` : l.left !== null ? `walked away after ${l.left - l.checkin} min` : l.checkin !== null ? "still waiting" : "–";
  tip.innerHTML = `<b>${esc(l.name)}</b> · ${esc(l.kind)}${l.appt !== null ? `, appt ${clock12(l.appt)}` : ""}<br>Told at check-in: ${esc(told)}<br>Actual wait: ${esc(actual)}`;
  tip.hidden = false; tip.style.left = ev.clientX + 14 + "px"; tip.style.top = ev.clientY + 10 + "px";
}
function renderDecisions(o) {
  $("decisions").innerHTML = o.decisions.length ? o.decisions.slice(0, 80).map((d) =>
    `<div class="e${ui.focusT === d.t ? " focus" : ""}"><span class="w">${esc(d.time)}</span><b>${esc(d.who)}</b>: ${esc(d.what)}<div class="muted">${esc(d.why)}</div></div>`).join("") : `<p class="muted">No decisions yet.</p>`;
}
async function renderDetail(c) {
  if (!ui.selected) return;
  const key = `${ui.selected}|${c.t}|${ui.focusT}`;
  if (key === ui.detailKey) return;
  ui.detailKey = key;
  try {
    const d = await api(`/api/patient?pid=${encodeURIComponent(ui.selected)}${ui.at !== null ? `&at=${ui.at}` : ""}`);
    $("detail-title").textContent = `Patient log: ${d.name} (${d.kind}, ${d.persona})`;
    $("detail").innerHTML = d.log.map((e) => `<div class="e${ui.focusT === e.t ? " focus" : ""}"><span class="w">${esc(e.time)}</span><span class="s">${esc(e.src)}</span>${esc(e.text)}</div>`).join("");
    const f = $("detail").querySelector(".focus"); if (f) f.scrollIntoView({ block: "nearest" });
  } catch (e) { $("detail").innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}
async function loadSuites() {
  try { ui.suites = await api("/api/suites"); } catch (e) { $("suite").innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  const s = ui.suites[0];
  if (!s) { $("suite").innerHTML = `<p class="muted">No saved test run yet. Run <code>python3 -m evals</code>.</p>`; return; }
  window._srefs = [];
  const rows = s.checks.map((c) => {
    const fails = c.passed === false ? `<ul class="evid">${c.evidence.slice(0, 5).map((e, i) => {
      const r = c.refs[i] || {}; const n = window._srefs.push({ ...r, scenario: c.scenario }) - 1;
      return `<li>${r.kept ? `<a data-sref="${n}">${esc(e)}</a>` : `<a class="dead" title="This day's saved run was pruned">${esc(e)}</a>`}</li>`; }).join("")}</ul>`
      + (c.failing_kept.length ? `<div class="small">Open a failing patient mix: ${c.failing_kept.map((sd) => { const n = window._srefs.push({ seed: sd, scenario: c.scenario, t: null, pid: null, kept: true }) - 1; return `<a class="linkish" data-sref="${n}">mix ${sd}</a>`; }).join(" ")}</div>` : "") : "";
    return `<tr><td><b>${esc(c.id)}</b><div class="small muted">${esc(checkName(c.id))}</div></td><td>${esc(scName(c.scenario))}${c.group === "hold-out" ? ` <span class="pill">held back</span>` : ""}</td><td>${esc(c.score)}${fails}</td><td class="status ${c.passed === null ? "info" : c.passed ? "pass" : "fail"}">${c.passed === null ? "info" : c.passed ? "pass" : "fail"}</td></tr>`;
  }).join("");
  $("suite").innerHTML = `<p>Test run ${esc(s.suite_id)} · ${s.seeds} patient mixes of each kind of day. Click a failure to open that day’s saved run at that minute.</p>
    <div class="scrollx"><table class="score"><tr><th>Check</th><th>Day</th><th>Score</th><th>Result</th></tr>${rows}</table></div>`;
  $("suite").querySelectorAll("[data-sref]").forEach((a) => (a.onclick = () => openSaved(s.suite_id, window._srefs[+a.dataset.sref])));
}

// ---------------------------------------------------------------- results
function tile(k, v, sub) { return `<div class="tile"><div class="k">${esc(k)}</div><div class="v">${v}</div><div class="s">${sub}</div></div>`; }
function renderFinance(f, score, c) {
  if (!f) { $("finance").innerHTML = `<p class="muted">Start a day.</p>`; return; }
  const d = f.derived, n = f.counts;
  const sv = (x) => (x === null ? `<span class="muted">hidden</span>` : x.toFixed(2));
  const grp = d.satisfied_by_group;
  const e10 = score.find((r) => r.id === "E10");
  const ai = n.model_calls > 0;
  $("finance").innerHTML = `<div class="tiles">
    ${tile("Walk-ins who left before being seen", `${pct(d.walkaway_rate)} <span class="muted">vs ${pct(d.baseline_walkaway_rate)} without</span>`, `${n.walkaways} of ${n.walkins} with the product; ${n.baseline_walkaways} of ${n.baseline_walkins} without (same people, same day) · partly built in, see the note above`)}
    ${tile("Satisfaction: inside the range vs past it", `${sv(grp.inside.mean)} <span class="muted">vs ${grp.over.mean === null ? "hidden" : grp.over.mean.toFixed(2)}</span>`, `1–5 scale; inside (${grp.inside.n}) vs waited 15+ min past it (${grp.over.n}); groups under ${d.min_group} hidden`)}
    ${tile("Running cost for this day, modeled", "$" + d.cost_per_day_modeled.toFixed(2), `${n.messages} simulated texts${ai ? `; ${n.model_calls} AI calls billed $${n.model_usd.toFixed(2)} (subscription), $${(n.model_usd_modeled ?? 0).toFixed(2)} at API prices` : "; no AI calls"}`)}
    ${tile("Numbers match the logs", e10 ? esc((/(\d+)\/(\d+)/.exec(e10.score) || []).slice(1).join(" of ") || e10.score) : "–", e10 && e10.passed === false ? `<span class="err">${esc(e10.evidence.slice(0, 2).join("; "))}</span>` : "every figure here is recounted from the raw records")}
    ${tile("Patients seen", n.seen, `${n.checked_in} checked in; room use ${pct(d.room_utilization)}`)}
    ${tile("Range covered the real wait", pct(d.coverage), `${n.cov_num} of ${n.cov_den} waits inside the range`)}
    ${tile("Waited well past the range", pct(d.false_reassurance), `${n.fr_num} of ${n.fr_den} walk-ins waited 15+ min past the top`)}
    ${tile("Page said “call the clinic”", pct(d.decline_rate), `${n.declined_open} of ${n.views_open} open minutes`)}
    ${tile("“How long?” at the desk", n.desk_questions, `staff time ${d.staff_minutes_per_run_modeled} min, modeled (${n.presses} taps, ${n.approvals} approvals)`)}
    ${tile("No-shows / late", `${pct(d.noshow_rate)} / ${pct(d.late_rate)}`, `${n.noshows} of ${n.booked} booked; ${n.late} of ${n.sched_checked_in} late`)}
    ${tile("Survey: accurate / satisfied / reuse", `${sv(d.survey_accurate)} / ${sv(d.survey_satisfied)} / ${sv(d.survey_reuse)}`, `1–5 scale, ${d.survey_n} answers${c.source.demo ? "; named patients answered as AI agents" : ""}`)}
  </div>`;
}
async function renderResultsSuite() {
  const s = (await suites()).find((x) => x.finance);
  if (!s) { $("results-suite").innerHTML = ""; return; }
  const sc = Object.keys(s.finance);
  const W = sc.map((k) => [k, s.finance[k].derived]);
  const bar = (v, color) => `<i style="width:calc(${Math.min(100, v * 100)}% * 0.82);background:${color}"></i>`;
  const costs = W.map(([, d]) => d.cost_per_day_modeled);
  const avg = (f) => W.reduce((a, [, d]) => a + (d[f] ?? 0), 0) / W.length;
  $("results-head").innerHTML = `<section class="card ev-head" aria-label="The short version">
    <div><div class="big">${pct(avg("coverage"))}</div><div class="s">of waits fell inside the range patients were shown; ${pct(avg("false_reassurance"))} waited 15+ minutes past it</div></div>
    <div><div class="big">${pct(avg("walkaway_rate"))} <span class="muted" style="font-size:.55em">vs ${pct(avg("baseline_walkaway_rate"))} without</span></div><div class="s">of walk-ins left before being seen. Mostly built into the simulation, not measured (why: under “See all the numbers”)</div></div>
    <div><div class="big">$${Math.min(...costs).toFixed(2)}–${Math.max(...costs).toFixed(2)}</div><div class="s">running cost per day, modeled (text messages; no AI cost on test days)</div></div>
    <div class="ev-head-note small muted">Averages across ${W.length} kinds of day, ${s.seeds} patient mixes each, from the test run on ${esc(shortDate(s.suite_id))}.</div></section>`;
  $("results-suite").innerHTML = `<h2 class="h2">Across every kind of day <span class="small muted" style="font-weight:600">(test run on ${esc(shortDate(s.suite_id))}, ${s.seeds} patient mixes each)</span></h2>
    <div class="results-grid">
    <section class="card"><div><div class="h3" style="margin:0">Walk-ins who left before being seen</div><div class="small muted">Same day, same patients, with and without the product</div></div>
      <div class="legend"><span><i style="background:var(--accent)"></i>With the product</span><span><i style="background:var(--without)"></i>Without</span></div>
      <div class="wbars">${W.map(([k, d]) => `<div class="wbar"><div class="d">${esc(scName(k))}</div>
        <div class="b" title="With the product">${bar(d.walkaway_rate, "var(--accent)")}<b class="mono">${pct(d.walkaway_rate)}</b></div>
        <div class="b" title="Without the product">${bar(d.baseline_walkaway_rate, "var(--without)")}<span class="mono">${pct(d.baseline_walkaway_rate)}</span></div></div>`).join("")}</div>
      <div class="callout">${ICON.info}<div><strong>Built into the simulation.</strong> A simulated walk-in who sees a range waits until about 20 minutes past its top; one with no information leaves after a fixed time. Most of this gap comes from that rule, not from anything measured.</div></div></section>
    <section class="card"><div><div class="h3" style="margin:0">How satisfied with the wait?</div><div class="small muted">Average of 1–5, simulated survey after each visit</div></div>
      <div class="scrollx"><table><tr><th>Day</th><th class="num">Inside the range</th><th class="num">Waited past it</th></tr>${W.map(([k, d]) => { const g = d.satisfied_by_group;
        const f = (x) => (x.mean === null || x.n < d.min_group ? `<span class="muted">hidden</span>` : x.mean.toFixed(1));
        return `<tr><td><b>${esc(scName(k))}</b></td><td class="num" style="color:var(--good-ink);font-weight:800">${f(g.inside)}</td><td class="num" style="color:var(--crit-ink);font-weight:800">${f(g.over)}</td></tr>`; }).join("")}</table></div>
      <div class="small muted">“Hidden” means fewer than ${W[0][1].min_group} answers, so the group is not shown.</div>
      <div class="callout">${ICON.info}<div><strong>Also built in.</strong> On rule-based days, survey answers come from a formula plus random noise, so “a wrong promise lowers satisfaction” is true by design. Real surveys would test it.</div></div>
      <div class="tile" style="background:var(--surface-2);border:none"><div class="k">Running cost per simulated day, modeled</div><div class="v mono" style="font-size:24px">$${Math.min(...costs).toFixed(2)}–${Math.max(...costs).toFixed(2)}</div><div class="s">simulated texts at a modeled rate; the rule-based test days make no AI calls</div></div></section>
    </div>`;
}
const runDate = (id) => { const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(id || ""); return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : id; };
function renderTrend(c) {
  const sc = c.source.scenario;
  const rows = (ui.suites || []).filter((s) => s.finance && s.finance[sc]).slice(0, 8);
  $("trend-note").textContent = `(${scName(sc)}, pooled over each test run’s versions of the day)`;
  $("trend").innerHTML = rows.length ? `<div class="scrollx"><table><tr><th>Test run</th><th class="num">Seen / day</th><th class="num">Range covered</th><th class="num">Waited past range</th><th class="num">Said “call”</th><th class="num">Left unseen with / without</th><th class="num">Satisfied (1–5)</th><th class="num">Cost / day, modeled</th></tr>${rows.map((s) => {
    const d = s.finance[sc].derived;
    return `<tr><td>${esc(runDate(s.suite_id))}</td><td class="num">${d.seen_per_run}</td><td class="num">${pct(d.coverage)}</td><td class="num">${pct(d.false_reassurance)}</td><td class="num">${pct(d.decline_rate)}</td><td class="num">${pct(d.walkaway_rate)} / ${pct(d.baseline_walkaway_rate)}</td><td class="num">${d.survey_satisfied ?? "hidden"}</td><td class="num">$${d.cost_per_day_modeled.toFixed(2)}</td></tr>`; }).join("")}</table></div>`
    : `<p class="muted small">No saved test run has numbers for this kind of day yet. Run <code>python3 -m evals</code>.</p>`;
}

// ---------------------------------------------------------------- test actors
ui.agentOpen = null;
let agentsTimer = null;
async function loadAgents() {
  if (ui.view !== "actors") return;
  let a;
  try { a = await api("/api/agents"); } catch (e) { $("agents").innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  const pill = (p) => {
    if (!p.in_run) return `<span class="pill">not in this day</span>`;
    const f = p.fidelity;
    if (!f) return `<span class="pill">no data yet</span>`;
    // Habits like "goes quiet once or twice a day" can only be judged when the day is over.
    if (!ui.last?.control?.done && f.status !== "untested") return `<span class="pill warn" title="Judged when the day is over">so far: ${f.status === "pass" ? "on track" : "not seen yet"}</span>`;
    return `<span class="pill ${f.status === "pass" ? "ok" : f.status === "fail" ? "bad" : ""}">${f.status === "pass" ? "✓ behaves as written" : f.status === "fail" ? "✕ drifted" : "untested"}</span>`;
  };
  const card = (p) => `<button class="agent ${ui.agentOpen === p.id ? "open" : ""}" data-agent="${esc(p.id)}">
      <span class="agent-top"><strong>${esc(p.title)}</strong>${pill(p)}</span>
      <span class="small muted">${p.fidelity ? esc(p.fidelity.metric) + (p.fidelity.target ? ` · target ${esc(p.fidelity.target)}` : "") : p.in_run ? "" : "Not on duty in this kind of day."}</span>
      ${a.llm && p.in_run ? `<span class="small">${p.calls.n} AI decision${p.calls.n === 1 ? "" : "s"}${p.calls.ok === p.calls.n ? (p.calls.n ? ", all usable" : "") : `, ${p.calls.ok} usable`}</span>` : ""}</button>`;
  const open = a.personas.find((p) => p.id === ui.agentOpen);
  const detail = open ? `<section class="card agent-detail">
      <h4>${esc(open.title)} <span class="tag-actor">Simulated person (test actor)</span></h4>
      <p class="small muted">Prompt file: prompts/actors/${esc(open.id)}.md, plus the shared rules. Edit it and record a new AI day to change how this persona behaves.</p>
      <pre class="prompt">${esc(open.prompt)}</pre>
      ${open.recent.length ? `<h4>Latest decisions in this day</h4>${open.recent.map((c) => `<details><summary>${esc(c.time)} · ${esc(c.role)} ${c.ok ? "" : `<span class="pill bad">fell back: ${esc(c.error || "invalid")}</span>`}</summary>
        <p class="small muted">What it saw</p><pre class="prompt">${esc(c.prompt)}</pre><p class="small muted">What it decided</p><pre class="prompt">${esc(c.reply || "")}</pre></details>`).join("")}`
        : `<p class="small muted">${a.llm ? "No decisions yet at this minute." : "This day uses rule-based people, so there are no AI decisions to show. Press “Watch a day play out” to see the AI agents."}</p>`}
    </section>` : "";
  $("agents").innerHTML = `<section class="card"><p style="margin:0"><strong>Who plays the people in this day:</strong> ${esc(a.mode)}${a.llm ? ` · model: ${esc(a.model)} through Claude Code on a subscription ($0 billed)` : ""}.</p>
    <p class="small muted" style="margin:6px 0 0">The product (estimator, safety rules, texts) is plain code and never shares a prompt or an AI call with the test actors. Click a persona to read its prompt and what it decided.</p></section>
    <div class="agents-grid">${a.personas.map(card).join("")}</div>${detail}
    <details class="card"><summary class="small" style="font-weight:600">Shared rules every test actor follows</summary><pre class="prompt">${esc(a.rules)}</pre></details>`;
  $("agents").querySelectorAll("[data-agent]").forEach((b) => (b.onclick = () => { ui.agentOpen = ui.agentOpen === b.dataset.agent ? null : b.dataset.agent; loadAgents(); }));
  clearTimeout(agentsTimer);
  if (ui.last?.control?.running) agentsTimer = setTimeout(loadAgents, 3000);
}

// ---------------------------------------------------------------- loop
let polling = false, timer = null;
async function poll(now) {
  if (polling && !now) return;
  polling = true;
  try {
    const q = `/api/state?pid=${encodeURIComponent(ui.pid)}&lang=${ui.lang}${ui.at !== null ? `&at=${ui.at}` : ""}`;
    const s = await api(q);
    ui.last = s;
    setupMeta(s.meta);
    if (!s.loaded) { renderControl(s); return; }
    if (ui.at !== null && s.control.following) ui.at = null;
    await suites();
    renderControl(s);
    renderPhone(s.phone);
    renderStaff(s.staff, s.control);
    renderMoment(s);
    teaseEvals();
    renderScore(s.scorecard, s.control);
    if (ui.view === "inspect") renderTimeline(s.observer);
    renderDecisions(s.observer);
    renderFinance(s.finance, s.scorecard, s.control);
    renderDetail(s.control);
    if (ui.view === "evals") renderTrend(s.control);
    $("err").textContent = $("err").dataset.sticky ? "" : $("err").textContent; delete $("err").dataset.sticky;
  } catch (e) { $("err").textContent = e.message; $("err").dataset.sticky = "1"; }
  finally {
    polling = false;
    clearTimeout(timer);
    timer = setTimeout(poll, ui.last?.control?.running ? 300 : 1500);
  }
}
renderLegend();
showView(location.hash.slice(1) || "clinic", false);
poll(true);

// ---------------------------------------------------------------- when something goes wrong (first screen)
const WRONG = {
  en: [["stale", "The desk’s data is too old", "Instead of guessing, the page asks patients to call."],
       ["urgent", "A text mentions urgent symptoms", "A fixed reply, and a staff member is alerted. No AI involved."],
       ["closed", "The clinic has closed", "New patients are told it’s closed; people already checked in are reassured."],
       ["language", "A text in another language", "One reply in English and Spanish, with the emergency line in both."],
       ["behind", "The schedule is running behind", "Booked patients get a heads-up. On AI days an AI helper drafts it; the desk approves it before it goes out."]],
  es: null };
let fixedTexts = null;
async function renderWrong() {
  try { fixedTexts = fixedTexts || await api("/api/texts"); } catch (e) { return; }
  const T = fixedTexts[ui.lang] || fixedTexts.en;
  $("wrong-grid").innerHTML = WRONG.en.map(([k, title, why]) =>
    `<div class="wcard"><b>${esc(title)}</b><div class="says">${esc(T[k])}</div><div class="why">${esc(why)}</div></div>`).join("");
}
renderWrong();
document.querySelectorAll("[data-lang]").forEach((b) => b.addEventListener("click", () => setTimeout(renderWrong, 0)));

// ---------------------------------------------------------------- light / dark
// Light by default (clinics are bright places); the choice is remembered on this device only.
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  $("theme-toggle").textContent = t === "dark" ? "☀ Light" : "☾ Dark";
  try { localStorage.setItem("theme", t); } catch (e) {}
}
setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
$("theme-toggle").onclick = () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");

// Online demo: "Try a different day" needs the local server, so say how instead.
if (STATIC_MODE) {
  const body = document.querySelector("#setup .setup-body");
  if (body) { [...body.children].forEach((e) => (e.hidden = true)); body.insertAdjacentHTML("afterbegin", `<p style="margin:12px 0">This online version replays one recorded afternoon. To run other kinds of day, different crowds, or approve suggestions yourself, run it on your own computer: it’s two commands, in the <a href="https://github.com/bessiec/clinic-waittime-demo#watch-it-about-4-minutes" target="_blank" rel="noopener">README</a>.</p>`); }
}
