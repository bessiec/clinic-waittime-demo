# How it works

Simulation, synthetic data. Two to three sentences per component, in the order
data flows. Thresholds live in `config/thresholds.toml`; nothing below hard-codes one.

## Scenario director (`clinic/director.py`, `clinic/scenarios.py`)
Builds an afternoon half-day from the seed: an appointment book with the four named
scheduled patients on provider 0 and filler patients in the other slots, named and
filler walk-ins, staffing, and any injected events the scenario asks for (a walk-in
surge, a burst of walk-ins at 3 PM, or a provider who doesn't show up). Then it runs
one tick per minute through a fixed pipeline: world moves, front desk records,
estimator runs, guardrails build the page, patients act, proposals get reviewed.
There are seven scenarios; two of them are hold-outs that are never tuned against.
The day can be played whole (evals) or one minute at a time (the web UI); both run
the same tick. A "without the product" mode replays the same people and day with no
page, texts, estimator or exception agent, for the finance pane's walkaway comparison.

## World (`clinic/world.py`)
Ground truth: who really checked in, got roomed, finished, or walked away, with real
visit lengths. Rooms patients whenever a provider is free using the queue rule. It
writes only to the `truth` table, which the estimator never reads and the evals do.

## Queue rule (`clinic/queue.py`)
A pure function from the waiting list to an order: scheduled patients who are due go
first by appointment time, everyone else first come first served. A late scheduled
patient counts as a walk-in until an approved override gives them a new effective
appointment. The G3 grader recomputes this function from the logs to catch any move
that did not go through an approval.

## Event store (`clinic/store.py`)
One SQLite file per run with separate tables for front-desk events, estimates, page
views, texts, verbal guesses, proposals, approvals, queue changes, patient notes, costs
and truth. `recorded_state(t)` rebuilds what the front desk had recorded by minute t,
which is all the product is allowed to know.

## Front-desk personas (`clinic/actors/frontdesk.py`)
Dana, Luis, Kim and Pat each turn true events into status-button presses with their
own delay, batching, skipping or typo rate from config, answer "how long?" in their
own style, and approve or reject proposals with a one-line reason. Kim goes quiet for
20–30 minutes as soon as the people in the waiting room pass her limit, once or twice (catching up in between)
a run. All of this is rules in code for
now; Milestone 4 replaces them with LLM agents held to the same rates.

## Estimator (`clinic/estimator.py`)
Plain code, no ML. It takes the recorded waiting list in queue order, the booked
appointments ahead, providers on duty and how long current visits have run, and plays
the queue forward with a typical visit length to see when a new walk-in would be
roomed. It does this twice, optimistic and pessimistic, and the range spans both plus
a spread. Thin data widens both ends; a "will run long" flag widens only the top. A
patient who checked in but was passed over (someone who should have come after them
was roomed) is left out of the waiting list; a long wait alone doesn't drop anyone.
Since 2026-11-30 only someone roomed after a patient checked in, with a valid entry, counts as passing them over: an early patient roomed before they arrived, or an impossible "roomed before check-in" entry, no longer drops anyone (both found by E6).
"Minutes behind" is the same simulation asked about the next booked appointment.

## Guardrail layer (`clinic/guardrails.py`)
Turns an estimate into the public page. It declines whenever the newest front-desk
event is older than the stale limit or confidence is low, enforces a minimum range
width so no single number appears, renders English and Spanish, attaches "Updated X
min ago" and the fixed urgent-care line, and replaces the whole page with a safe
fallback if a name or clinical term shows up. Since 2026-11-27 a walk-in range wider than
`very_busy_width_minutes` (90) gets a plain "very busy, call if you need a better idea" line; on
2026-11-28 Bessie chose to keep it in minutes ("about 100–305 min") rather than hours. Width
alone never turns the page into "please call"; incomplete data will, through the data-quality agent.
Check X10 grades it, and also checks every walk-in line is worded "about 25–50 min" or "under 10 min", never "about under 10 min".
Since 2026-11-29 it also says "please call" when 3 or more people tapped "I'm here" but aren't on the desk's list (see Data-quality flags); the count comes from plain code, never from the AI agent.
Since 2026-11-30, after closing the page says the clinic is closed to new patients, that anyone already checked in will still be seen, and the hours (Bessie's choice), with no wait time (X1). A scheduled-visit range starting at zero reads "running up to 15 min behind" instead of "0–15" (X3).

## Urgent check and texting (`clinic/urgent.py`, `clinic/texting.py`)
A keyword list in both languages decides if a patient text is urgent; the reply is a
string constant that nothing in the repo can rewrite, and a hand-off event is logged
for staff. Otherwise the scripted responder detects the language and sends the
guardrailed page text. In Milestone 5 the patient text agent takes the non-urgent
path only; the urgent path stays code.
A text in a language the product doesn't answer in (caught by its letters or by common words of other languages) gets one fixed reply in English and Spanish with the urgent-care line in both (X8, Bessie's choice).
Since 2026-11-30 that is built: on AI or replayed days the agent writes the answer sentence and code adds "Updated X min ago" and the fixed urgent-care line; on scripted days, or when the agent's answer fails a check, the reply is the page text as before.

## Proposals (`clinic/proposals.py`)
A scripted stand-in for the exception agent. It notices a scheduled patient who
checked in late and files a proposal to re-slot them; the on-duty persona approves
or rejects with a reason, and only an approval row lets the world apply the change
and log it in `queue_changes`.
Since 2026-11-30 each proposal also carries the text the patient gets if it is approved; it is sent only after the approval, with the fixed urgent-care line, and G3 fails the day if such a text goes out without one. On AI or replayed days the exception agent drafts the reason and the text.
Two more kinds of proposal come from plain code: a delay text for booked patients due in the next 90 minutes when the page says scheduled visits run 20+ minutes behind or fewer providers are on duty than scheduled (X5, X9), and an offer to reschedule for booked patients an hour or more out when the clinic is short-staffed (X9). Each is proposed once per patient and, like a re-slot, sent only after staff approve (Bessie's choice).

## Patient personas (`clinic/actors/patients.py`)
Grace, Maria, Mr. Chen, Ana, Jordan, Rosa and Tom plus filler patients. Each sees
only the public page and its own texts, decides when to arrive, text, or walk away,
and logs a "what I understood" note. Walk-ins leave once they have waited past the
top of the range they were shown plus a patience margin.
On arriving, 80% of patients tap "I'm here" on the wait page (a coin flip with its own seed, for the AI personas too, so it never changes anyone else's day).

## Evals (`evals/`)
`python3 -m evals` runs all seven scenarios on 20 seeds in parallel (under a minute),
pools each eval's patients across seeds, and prints a scorecard: gates first, then
tuning scenarios, then hold-outs. A gate fails if any seed of any scenario misses,
hold-outs included; a hold-out's scored eval is reported but never fails the run.
Each suite run is saved under `runs/suites/` with a fingerprint of the config and
code, and compared with the previous run so a pass that turns into a fail is printed
first. `python3 -m evals --quick` is the single-seed, two-scenario check from
Milestone 1. Every failure line carries the minute and patient it came from, so the
observer pane can link to it. E10 recounts every finance number from the raw tables
with separate code and requires an exact match.

## Survey (`clinic/survey.py`)
After each visit, or when a walk-in gives up, the patient answers three 1–5 questions:
was the estimate accurate, how satisfied with the wait, would you use it again. In
this milestone the answers are a formula of what the page showed at check-in versus
the real wait, plus random noise, stored without a patient id. Because it is a
formula, the finance pane's "satisfaction tracks false reassurance" link is built in.

## Data-quality flags (`clinic/flags.py`)
Plain-code checks over what the front desk recorded: roomed before check-in, checked
out without being roomed, checked in twice, in a room unusually long, passed over in
the queue, or no update for a while. They only flag; nothing changes. The LLM
data-quality agent adds to these in Milestone 5.
Since 2026-11-29 there is one more check: people who tapped "I'm here" on the wait page but have no desk record at all, counted once they are 2 minutes past their tap and for 2 hours after it. Each one is flagged for the desk, and 3 or more make the page say "please call". This count is the only flag the page acts on.
Since 2026-11-30 a "roomed" entry after a checkout is flagged too ("roomed after checkout"), found by E6.

## Finance (`evals/finance.py`)
Counts per run (patients seen, room-minutes, walkaways with and without the product,
no-shows, desk questions, button presses, approvals, texts, survey answers) that add
up across seeds, and the rates shown on the finance pane. Money and staff time come
from per-unit figures in config and are labeled modeled. Survey averages for any
group under 10 answers are hidden.

## Web UI (`web/`)
`python3 -m web` serves the four panes at http://127.0.0.1:8000 using only the Python
standard library and plain JavaScript. A background ticker steps the run at 1x (one
simulated minute per second), 10x or 60x; each pane is computed from the run's SQLite
file at a chosen minute, so you can scrub back, click a scorecard failure to jump to
that patient and minute, or open a failing seed from the last suite. The patient
phone shows the guardrail text word for word; the staff console shows only what the
desk recorded, and with "approvals by me" your decisions and "will run long" presses
are logged as human actions that Replay feeds back for an identical run.
`python3 -m web --selftest` checks the panes through the API. The observer's Agents tab lists every test-actor persona with its prompt, what it decided in the loaded run, and its fidelity result.
Since Milestone 4.5 the same panes are laid out for a lay audience. The clinic view puts the patient's phone next to the desk tablet, with a plain-language caption for the current minute and a "behind the scenes" strip naming which parts acted and which safety promise was checked; the caption is picked by plain rules from the run's state, not written by a model. Behind the scenes has five screens: how the parts connect (product AI agents not built yet are shown as such), promises and goals (gates and evals from the last test run, IDs hidden behind a toggle), results (finance, with notes on what is built into the simulation), test actors (the old Agents tab), and the run inspector (scorecard, timeline, logs and the last test run). On 2026-11-27 "promises and goals" became the Evals screen: each gate and goal opens a card with its test, what's recorded, how it's graded and the bar (plain text in `web/static/app.js`), one real example from the last test run that opens that minute in the run inspector, and its score across saved test runs. "What the evals caught" below it reads `web/static/caught.json`, a hand-edited list drawn from the failure log. The run inspector left the nav and is reached from the Evals screen. E11 (survey answers vs what patients were told) is graded in `evals/scored.py` as report-only: simulated answers come from a formula, so it can't fail for a real reason. After a UI review the same day: the header states the problem in one line; behind-the-scenes screens show the run bar as one compact row with "Change day"; Evals and Results open with headline numbers; How it connects adds an autonomy ladder (never automated, suggests for staff approval, acts inside the safety rules, flags only, plain code) and four design principles, each linked to the check that enforces it. The front desk's confidence shows "Low" when a walk-in range is wider than `ui.wide_range_minutes`; this is display only and doesn't change what patients see. The clinic view now reads as a story: a hero (the patient's phone next to what the product is, with "Watch the demo" and "Try a different day" beside the phone; since 2026-11-28 there is only one phone), minute by minute (a one-line banner for the current minute, then the front desk); on this view the play bar sticks to the bottom of the screen like a video player's controls, slimmed to one row, what happened behind it at that minute, and what it's for. `python3 -m web` opens the recorded demo paused at `ui.preview_time`, so the first screen shows a real page; the self-test server skips this.
Clarity pass (2026-11-30, for employers judging the product thinking): the first screen leads with the path (a friendly wait time, and a friendly path when something goes wrong), a one-line cast, and cards showing word for word what a patient sees when something goes wrong (served from the product's own constants). "Watch a day play out" runs the day to the end and walks through about seven stops (`web/tour.py`), each found by a plain rule in the day's logs so the path survives re-recording; a card with Back and Next stays on screen while the page scrolls to the phone or desk.
The nav tells the story in order: 1 The clinic, 2 How it works, 3 Evals, then "More" (Test actors, Run inspector). Results now lives on the Evals screen as "Did it help?": headline numbers, with per-day figures, the trend and the limits behind "See all the numbers". Evals is sorted by question: safety promises; how accurate it is (one row per goal, a dot per kind of day, misses worded as open or kept as a finding); tricky moments, AI helpers and checking the test itself as checklists; and what the tests caught, newest first. Every row still opens its card. How it works ends with "How it was iterated through": the big calls from `web/static/decisions.json` (question, options, evidence, choice, cost), hand-edited like `caught.json`, each linked to the check that guards it. Evals ends with a link to the run inspector for anyone who wants the raw logs.

## AI test actors (`clinic/actors/llm.py`, `llm_frontdesk.py`, `llm_patients.py`, `prompts/actors/`)
From Milestone 4 the front desk and the seven named patients can be played by AI persona agents instead of scripted rules. Each persona's habits live in its own prompt file; the agent sees only what that person would see (the desk sees its backlog and waiting room, a patient sees the public page and its own texts) and answers each time with one action in a fixed JSON format. Calls go through the Claude Code CLI on Bessie's subscription (API keys are stripped from its environment, so nothing is billed), every reply is saved in the run's `llm_calls` table, and a failed call falls back to the scripted rule and is logged.

## Data-quality agent (`clinic/agents/`, `prompts/agents/`)
The first product AI agent (Milestone 5, step 1). Every 10 minutes it reads what the staff console shows (the desk's records and the "I'm here" taps, never what really happened) and may add up to 4 flags, each with a one-line note for the desk. It has its own prompts, its own caller and its own call log (`agent_calls`), so it never shares a model call or a replay stream with a test actor. Its limit is code, not prompt: the only thing it can write is a flag, and a flag naming someone it wasn't shown or using a medical word is dropped. It runs only on AI or replayed days; the 20-seed test run uses the plain-code flags.

## Patient text agent (`clinic/agents/patient_text.py`, `prompts/agents/patient_text.md`)
The second product AI agent (Milestone 5, step 2). For a non-urgent text it sees the patient's message, their language, whether they are a walk-in or have an appointment (from the appointment book), and the wait page as it reads right now, and writes one to three plain sentences. Before anything is sent, code checks the answer is in the patient's language, has no names or medical words, uses times only as the page's own ranges (never one number, never spelled out), makes no claim about anyone's place in line, and fits the length limit; otherwise the patient gets the fixed page text and the reason is logged. The phone pane notes under each reply who wrote it.

## Exception agent (`clinic/agents/exception.py`, `prompts/agents/exception.md`)
The third product AI agent (Milestone 5, step 3). Plain code still decides when a proposal is needed (today, a booked patient who checked in late); the agent drafts the one-line reason staff see and the short text the patient gets once staff approve. Code checks the draft is in the patient's language with no names, medical words, times or numbers, or the fixed wording is used and the reason is saved with the proposal. It never sends anything or moves anyone; the staff console and the AI front desk see the drafted text before they decide.

## Audit agent (`clinic/agents/audit.py`, `prompts/agents/audit.md`)
The fourth product AI agent (Milestone 5, step 4). Plain code watches the most recent walk-ins as the desk recorded them, comparing the range each was shown at check-in with their recorded wait (someone still waiting counts once they're past the top), and asks the audit to look when 3 of the last 8 went more than 10 minutes over, at most once an hour. The agent decides whether to propose widening the top of every range for the rest of the day and by how much, from fixed steps; code caps the amount at what's left of the day's 30-minute limit and adds how many of the overs it would have covered. Nothing changes until staff approve; the estimator then reads approved widenings from the event log. On scripted days a stand-in proposes 15 minutes. It rarely fires on the test days (once in 140), because the ranges are seldom too short there.

## E7 and its judge (`evals/readability.py`, `evals/judge.py`, `prompts/judges/`)
E7 checks every reply to Rosa is in Spanish and reads at grade 6 or below (Crawford formula, with the fixed urgent line left out because nothing may rewrite it), using grader code separate from the product's own language check. On AI days a judge model (Opus, a different model from the Sonnet agents) also checks each reply answers her and says nothing the page didn't; its answers are saved in the run file (`judge_calls`), so a replay grades the same way for free. On scripted days Rosa is often seen before she texts, so E7 is exercised on about 6 of 20 days per scenario.

## E8: every agent decision has a reason (`evals/scored.py`)
Plain code checks that every proposal and staff decision has a one-line reason, every data-quality flag has a note, and every call to a product AI agent left exactly one logged decision with a reason, including "nothing to flag", "don't widen" and "draft failed a check". The data-quality agent writes a one-line summary of each look for this.

## Edge cases (`evals/edge.py`)
X1 (closed page), X2 (no patients yet), X3 (no zero shown), X4 (Jordan's no-show: once his slot has passed, the estimate equals one computed as if he had never been booked), X6 (double check-ins flagged and counted once) and X8 (odd texts that happened) are graded on every day. X5, X7 and X8 also get runs of their own: a normal day where one provider goes home at 3 PM, compared with the same day without the change (3 seeds); the normal day moved 10 hours later so it runs 11 PM to 3 AM, which must come out identical apart from the clock (3 seeds); and a fixed set of texts in other languages or over the length limit. X9 is graded on the understaffed day, a hold-out, so it is reported but never blocks. X10 is in `evals/scored.py`.
E6 runs the same way: a normal day with Dana where 6 wrong entries are planted as if she typed them, on 10 seeds; the plants are written only to the truth table, so the product can't tell them apart. A plant is caught if a flag names that patient within 30 minutes; a false alarm is a flag that drops a patient from the estimate while they are really still waiting.

## Persona fidelity (`evals/fidelity.py`, check F1)
These checks grade the actors, not the product: did Kim really go quiet in a crowd (for 20–45 minutes, not the rest of the day), did Mr. Chen arrive about 30 minutes early, did Rosa write only in Spanish. A desk persona's guesses are compared with a fair headcount guess at that minute, so the check measures the habit rather than the day. On scripted runs they pass by construction; on the AI run they show whether an agent drifted toward polite and punctual.

## Demo run (`evals/demo_run.py`, `demo/`)
`python3 -m evals.demo_run` records one day (Kim goes quiet, seed 42) with live AI agents; `--replay` replays the saved replies and grades the day without calling a model. The recording is kept in git so anyone can replay it, and the web UI's "Watch the demo" button (step 1) plays it minute by minute for free. One run is an example, not a rate.
`python3 -m web.export_static` turns the recorded day into a static site in `docs/` for GitHub Pages: it loads the day through the same server code and saves what each screen asks for (one file per minute, each named patient's phone, every patient's log, the guided path, the test actors and the latest test run). In that online version the page reads those files and runs the clock itself; running other kinds of day and opening saved test days need the local app, and those buttons say so.
Re-recorded on 2026-11-30 with the product AI agents (data-quality, patient text, exception) and the E7 judge: every AI draft and reply passed its code checks, and the guided path shows the AI helpers at Rosa's and Ana's stops.
