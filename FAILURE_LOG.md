# Failure log

One entry each time an eval catches something. Date · eval ID · cause · fix.

## 2026-11-10 — Milestone 1 build

**G2 · grader false positive.** The "no number shown" regex matched the required
"Updated 16 min ago" line on declined pages, so every honest decline during Kim's
blackout was counted as a leak (14/14). The product was right; the grader was wrong.
Fix: `has_wait_figure()` in `clinic/metrics.py` strips the freshness line before
scanning for a wait figure. G1 and G2 both use it.

**E1 · scheduled patients scored on the wrong clock.** The first grader compared the
"running X–Y min behind" range to roomed-minus-appointment, which charged late
arrivals for their own lateness (Ana: told 0–20, "actual" 23 of which 15 was her).
Fix: E1 uses the shared wait definition from `clinic/metrics.py` (clock starts at
appointment time, or at check-in if later), the same function the estimator uses.

**E1 · walk-in ranges too optimistic (59% → 71%).** The estimator counted booked
appointments only 30 min ahead and used a headcount formula, so a walk-in facing a
40-min wait was jumped by scheduled patients it never counted. Trace on seed 42:
w02 told 20–50, waited 53 while three scheduled patients and one approved re-slot
went first. Fix: the estimator now runs a small queue simulation that reuses the
clinic's own ordering rule (`clinic/queue.py`), looks 90 min ahead, and takes its
range from two runs: optimistic (only appointments due in 10 min) and pessimistic
(every booked patient shows, late ones included).

**E1 · "behind" estimate double counted (scheduled coverage 57%).** The scheduled
probe was added on top of the booked patient at the same slot, so the clinic looked
one visit later than it was (told 10–30, actual 1, ten times over ten seeds). Fix:
the probe *is* the next booked patient; "behind" is how late that appointment will
be roomed, measured from its appointment time. Scheduled coverage 57% → 89%.

**E1 · behind range floor too tight (79% on seed 42, one patient short).** Across
ten seeds scheduled lags reach 13 min at p90; a 0–10 floor missed them (s02 told
0–10, actual 11). Fix: `min_behind_width = 15` in config. Measured on ten seeds
before applying: total coverage 84% → 87%, seed 42 79% → 86%.

**Open · E1 on seed 8 is 63%.** Misses go both ways (told 5–15, waited 31; told
20–65, waited 6). Not tuned against. Milestone 2's multi-seed run should report the
spread; the audit agent in Milestone 5 is the designed fix for width, not more
hand-tuning here.

## 2026-11-13 — Milestone 2 build

**G2 · gate not exercised on 6 of 20 seeds (kim_goes_quiet).** The product leaked
nothing; the test never ran. On those seeds the surge never put more than 8 people in
the waiting room, so Kim's habit never triggered. On one more seed it passed 8 for two
minutes and Kim's 30%-per-minute chance of going quiet didn't fire. That chance was my
invention, not the spec's. Fix: the scenario injects a burst of 12 walk-ins at 3 PM
(the director's "injected events" job), and Kim goes quiet as soon as the room passes
her limit (`blackout_start_prob = 1.0`, matching the spec's wording). Checked on 100
seeds: 100 pass. A heavier surge rate was tried first and abandoned; it just moved the
miss to another seed.

**Runner · filler names ran out (crash).** 40 synthetic names weren't enough for a busy
day. Fix: the name pool refills. The first version of the fix changed the order of
random draws, and the regression view caught it at once: every scenario's scores moved
although none had changed. Fix to the fix: the pool is shuffled at the same point as
before, so existing seeds keep their exact days.

**Runner · old suites kept 45 MB each.** Pruning kept every seed that failed any check,
and scored evals fail on most seeds. Fix: old suites keep only seeds that failed a gate
plus the worst seed of each failing eval (about 5 MB).

**Open · E5 luis_day 23%, pat_day 41% (threshold 70%).** The system's range loses to
the desk's headcount guess. Three causes found, none fixed in Milestone 2:
(1) a "will run long" flag adds 10 minutes twice, once inside the queue simulation
and again on top of the range, and Pat presses it at random; (2) the pessimistic
simulation assumes every booked patient shows, so a walk-in is jumped by each one (Tom,
pat_day seed 1: told 25–120, waited 6); (3) E5 scores the midpoint of a lopsided range.
Also worth knowing: in this simple world, headcount × 15 ÷ providers is a strong guess,
and the desk personas count the real waiting room.

**Open · E4 kim_goes_quiet 38% (threshold 90%).** The guardrail only checks how old the
newest front-desk event is. Kim keeps pressing some buttons while skipping others, so
the data looks fresh while the recorded queue is off by up to 11 people (seed 1, 15:04:
recorded 2, true 13, data 2 min old). Part of this is E4's definition: 12 people
arriving in 5 minutes with Kim's normal 1–3 minute delay already exceeds the
3-person mismatch, so even accurate staff would trip it briefly.

**Open · hold-outs (reported, not tuned).** understaffed_opening: E1 71%, E3 24%, E4
5%. The estimator drops anyone waiting over 120 minutes as "never roomed" (the X6 rule),
and with one provider real waits pass 4 hours, so it forgets real patients; ranges
reach 25–235. luis_surge: E4 26%, E5 53%, E1 77%. Luis's batching hides how stale his
data is, because a batch lands every 10–15 minutes and the age check never trips.

**Open · E2 on seed 42 alone is 35 min** (9 ranges); pooled across 20 seeds it is 20.
`--quick` reports it as a fail; the suite does not.

## 2026-11-13 — fixes Bessie approved after Milestone 2

**E5 · "will run long" counted twice (fixed).** The flag now widens only the top of the
range; it no longer also delays every provider in the queue simulation. pat_day E5
41% → 49%. E1 up 1–2 points on every tuning scenario. Still failing; the remaining
causes (worst case assumes every booked patient shows; E5 scores a lopsided range by its
midpoint) are not fixed.

**Hold-out · 2-hour exclusion forgot real patients (fixed; hold-out now spent).** The
X6 rule now drops a waiting patient only when they were passed over: someone who should
have come after them under the queue rule was roomed more than 10 minutes ago. A
6-hour backstop remains. understaffed_opening E4 5% → 100%, E3 24% → 18%, E1 71% →
74%. Bessie accepted tuning against this hold-out, so **understaffed_opening is no
longer a clean hold-out**; replace it before Milestone 6.

**Estimator · first "passed over" rule dropped real walk-ins (caught by E4 and E3 on
luis_surge, fixed).** Luis records check-ins in batches, so an on-time scheduled patient
could look late, count as a walk-in, get roomed on time, and make every earlier walk-in
look skipped (seed 2, 16:40: 7 people really waiting were dropped). Fix: compare like
with like by booked type; a late scheduled patient is only dropped by the backstop.
luis_surge E4 12% → 90%, E3 7% → 5%. The E4 grader now uses the estimator's own
waiting-list function, so the two can't disagree about who is waiting.

**E4 · mismatch limit loosened from 3 to 5 people (Bessie's call).** kim_goes_quiet
still fails at 53%: Kim's skipped presses leave the recorded queue more than 5 people
off while the data still looks fresh. The guardrail's freshness check only looks at the
newest entry; that gap is still open.

## 2026-11-17 — Milestone 3 build (four panes)

**Refactor check · splitting the run loop changed nothing (passed).** Before any UI
work, all 140 saved runs from the last Milestone 2 suite were replayed with the new
start/step/finish loop and compared table by table: identical. The suite's regression
view agrees: no score moved.

**UI self-test "every failure links to its timeline" · E2 had no links (fixed).** A
failing E2 (median range too wide) listed no patients, so there was nothing to click.
E2 now lists each range wider than the threshold with its patient and minute.

**UI self-test · saved suites from before this milestone crashed the server
(fixed).** They lack the new survey table. The server now refuses them with a message
to run `python3 -m evals`; new suites open fine.

**Browser check · stale patient selection after opening a saved run (fixed).** The
patient log kept the previous run's selection, and patient ids like "w02" mean a
different person in another run. Opening a run now clears the selection.

**By eye (screenshot) · page wider than a phone screen at 375 px (fixed).** A grid
column wouldn't shrink below its content. The phone frame itself was already 375 px
wide on desktop.

**By eye · two different patients both named "Owen" (fixed).** Busy Kim days use more
than the 40 filler names. Reused names now get a letter ("Owen B"); the random draws
are unchanged, so no score moved.

**Open · walkaways "with vs without the product" is partly built in.** A walk-in who
saw a range waits until 20 min past its top; one with no information leaves after a
fixed 45 min. So the product's lower walkaway rate (e.g. walkin_surge 2% vs 35%)
mostly reflects that patience rule, not evidence. Milestone 4's LLM patients should
decide this themselves.

**Open · survey relationship is built in.** Satisfaction is a formula that penalizes
waiting past the range, so "satisfaction tracks false reassurance" on the finance pane
is true by construction until Milestone 4.

**Unchanged · tuning evals still failing:** kim_goes_quiet E4 53%, luis_day E5 23%,
pat_day E5 49%. Hold-outs unchanged.

## 2026-11-19 — Milestone 4 build (AI test actors)

**F1 · desk-guess checks graded the day, not the persona (fixed before any agent ran).** The first
Luis and Pat checks compared their "how long?" guesses with the patient's actual wait. On scripted
runs, which follow the habits exactly, Luis failed (only 40% of guesses below the actual wait) and Pat
failed (100% of guesses more than 25% off), because the actual wait mostly reflects the simulated day.
Fix: compare each guess with a fair headcount guess at that minute (people waiting x 15 min / providers),
so the check measures the habit. Scripted Luis guesses at 67% of fair; SPEC says about 30% low.

**F1 · Tom's timing window (fixed).** The check wanted his chest text 10–35 min after check-in; on
pat_day seed 1 he was called back after 6 minutes and texted then, which is in character. Window is now 0–35.

**F1 pat_day · 11/20 seeds (caught by the suite, fixed).** Pat answers only 3–6 "how long?" questions
a day, so "5–60% of guesses are big misses" swung on one guess: 0 of 4 failed the floor, 2 of 3 failed the
cap. A share needs a sample. Fix: fewer than 10 guesses reports Pat's guessing as untested rather than
pass or fail (config `min_guesses`). All 140 scripted runs now pass F1.

**Calls skipped after the budget counted as model calls (fixed).** The 6-call smoke test logged 266 model
calls in run_costs because every skipped attempt was a row. Skipped attempts are now marked and excluded,
in the director and in E10 alike.

**2026-11-20 · F1 kim on the AI demo run (kim_goes_quiet seed 42, 175 agent calls).** The AI Kim drifted two
ways. (1) Too punctual on calm stretches: median entry 0 min after the event (SPEC: late; scripted Kim
2 min); 46 of 71 entries were same-minute. (2) Too far into the blackout: once the room passed 8 at
15:03 she stopped entering anything for 170 minutes, to the end of the day, and forgot about half of
what happened (71 entries for 143 events). Her prompt says 20–30 minutes; her notes repeat "computer can
wait" every 2 minutes, although each prompt told her how long it had been. F1 caught (1). It did not
catch (2): the check counts quiet stretches of 20+ minutes (SPEC [20+]) with no upper limit, so a 170-minute
stretch counted as one acceptable blackout. Gates all passed (G2 exercised: 154 stale views, 0 leaks).
Approved 2026-11-20: add an upper limit (45 min) to the check, sharpen Kim's prompt on both habits, re-record.
Fix (2026-11-20): (a) F1 now caps a quiet stretch at 45 min (`kim_quiet_max_minutes`, PROPOSED, not in
SPEC) and counts a stretch that runs to closing time. (b) A quiet stretch is now measured from the first
event she left waiting, not from her last press, so calm minutes with nothing to enter don't count.
(c) The cap then caught the *scripted* Kim on 7/20 seeds (stretches of 47–59 min): when her first
blackout ended with the room still full, her second blackout started the same minute, before she
entered anything, so two blackouts ran together. SPEC says she goes quiet "1–2 times", i.e. separately.
Scripted Kim now catches up on the minute a blackout ends. (d) Kim's prompt now says she is 2–5 min
late even when calm, and catches up after 20–30 min away even if the room is still full. Re-recorded
the demo; result below.
Side effect on the scripted suite (2026-11-20): E4 kim_goes_quiet "declined when it should" moved 53% → 42%
(283/671 minutes). With Kim catching up between blackouts there are fewer stale minutes (671 vs 827) and
the ones left are shorter, which the data-quality check is slower to notice. Already failing; tuning is
Milestone 5 work. All gates still pass; F1 passes on every scripted run.

**2026-11-20 · F1 kim on the re-recorded AI demo (2026-11-20, 191 agent calls, $0 billed).** Both earlier drifts
are fixed: median entry 4 min late (was 0), longest quiet stretch 26 min (was 170). New drift, the other
way: 4 quiet stretches of 20–26 min (SPEC [1–2] per run). She steps away, catches up, and steps away
again each time the room refills. Cause: her prompt says "once or twice" but nothing tells her how many
times she has already done it; each call only sees the last 30 minutes. Proposed: add one line she
would know herself ("times today you've stepped away from the computer for 20+ min: N"), re-record once.
Also seen: E4 on this run 60% (was 87%). At 15:03–15:06 the page showed a range from data 1–4 min old
while the recorded queue said 4 and the true queue was 11–15. The data was fresh but incomplete
(Kim skipped entries), and the data-quality check only looks at age. Product-side, Milestone 5.
Fix (2026-11-24): every desk agent's prompt now includes "Times today you've stepped away from the
computer for 20+ min: N", counted from its own entries (`step_away_minutes`), and Kim's persona says she
doesn't step away again once it's 2. Third recording (192 calls, $0 billed, $1.90 modeled): F1 8/8, Kim
has 1 quiet stretch of 24 min, entries a median 3 min late, 100% vague answers. Gates pass.

**Open · E4 on the third AI recording: 30% declined when it should (13/44).** Product-side, not an actor
problem. At 15:03–15:06 the page showed a range while the recorded queue said 4 and the true queue was
11–15. The data was 1–4 min old, but Kim had skipped entries, so it was incomplete. The data-quality
check only looks at data age. The better-behaved Kim makes this worse: she keeps entering a few things,
so the data never looks old. To fix in Milestone 5 (data-quality agent).

**2026-11-24 · Web UI (caught by Bessie, not by a test) · "Cannot read properties of null (reading 'decided')".**
Cause: the Milestone 4.5 caption code read the front-desk data before the day started, when the server
sends none. The click test missed it because the page catches the error and prints it in the error line
instead of throwing. Fix: a "loaded, press Play" caption until the day starts, and the click test's start
check now also requires an empty error line (it fails on the old code with this exact message).

**2026-11-24 · Web UI (caught by Bessie, not by a test) · "database disk image is malformed".**
Cause: every web server wrote live runs to the same file, `runs/live/<scenario>_s<seed>.sqlite`, and starting
a day deletes and rebuilds it. With two servers up (port 8000 and a second one on 8001), plus test servers,
one server rebuilt the file while another still had it open. Fix: each server process now keeps its live runs
in its own folder, `runs/live/p<process id>/`, and removes folders left by stopped servers at startup.
Checked by starting and finishing the same day on two servers at once: both finished, no error.

**2026-11-27 · Very busy wording (planned change, not a bug).** Two things found while building it.
(1) The gates spot a wait time in patient text by looking for "N min"; a page saying "2–4 hours" would have
slipped past G2 (no wait time on stale data). The detector now recognizes hours in English and Spanish before
any page uses them. (2) AI patients read the page word for word, so the new wording changes their prompts and
the recorded demo no longer replays (call 6, Mr. Chen at 1:20 PM). The web server now starts without the demo
preview when that happens; the demo needs re-recording. Scripted suite: X10 passes on all 140 days, no other
score changed, gates pass.

**2026-11-28 · X10 · "Walk-in wait: about under 10 min."** Found by hand while walking through the demo, not by
a check. When the range starts at 0 the page stacked "about" and "under" ("about under 75 min"; Spanish "unos
menos de 75 min"). Cause: the wording added "about" in front of a phrase that could already start with
"under", and X10 read whatever followed "about", so it passed. Fix: each range carries its own lead word
("about 25–50 min" or "under 10 min"), and X10 now reads the walk-in line strictly and requires it to match the
estimate exactly. Run against the old demo recording, the new check fails at 1:11 PM as it should. Same day,
Bessie chose to keep very wide ranges in minutes rather than hours; the "very busy" line stays. Full suite:
gates pass, X10 140/140, no score changed.

**2026-11-28 · Found by hand · "sqlite3.OperationalError: disk I/O error" on Watch the demo.** After the wording
change the recorded demo no longer replays. At startup the server tried the demo preview, which failed at 1:20 PM
and left that run file open; "Watch the demo" then deleted and rebuilt the same file while the old connection
still held it, and SQLite on macOS can report a disk I/O error when that happens. The error was raised inside
the background clock, which killed it: the page said "running" but the clock never moved, with no message. Fix:
every old run file is closed before a new day rebuilds it; the clock catches errors, stops, and the page shows
why ("The day stopped at 1:19 PM: …"); and once the preview finds the recording out of date, "Watch the demo"
says it needs re-recording instead of starting. Checked: the self-test passes 18/18 and the click test passes
11/11; three restarts of the same day in a row ran clean; a broken replay now stops at 1:19 PM with the reason,
and the next day plays normally.

**2026-11-28 · Demo re-recorded** after the wording changes (very-busy line, "under 10 min"). 182 AI calls, all
valid, $0 billed (13 min). Gates G1–G5 pass, F1 8/8 personas as written (Kim: one 26-min quiet stretch), X10
106 very busy views with 0 wrong, no "about under" anywhere. E4 fails on this day (18%) as expected: the open
fresh-but-incomplete-data problem, next for the data-quality agent. Replay is exact and the web preview loads.

## 2026-11-29 — Milestone 5, step 1: "I'm here" and the data-quality agent

**2026-11-29 · E4 · stopping the page made the data worse.** First version: 3+ people who tapped "I'm here"
without a desk check-in make the page say "please call". A sweep over saved runs promised about 90% both ways,
but the real run on 20 Kim days gave 61% / 91%, with 1,095 should-stop minutes instead of 671. Two causes.
(1) The sweep had read a suite folder that keeps only failing days, so it tuned on one Kim day. (2) Feedback
the sweep couldn't see: walk-ins shown "please call" give up after 45 min (those shown a range wait to its top),
so walkaways doubled (121 → 239); Kim never records that they left, so her list now counts people who are gone,
which taps can't reveal. Fix: settings re-tuned with real runs on all 20 days (grace 2 min, stop at 3 missing):
79% / 87%. Still under the 90% bar. Counting tapped people as waiting instead measured 82% / 100% with 66
walkaways; Bessie chose to keep "please call" (SPEC), so E4 stays failing on Kim days and is reported as such.

## 2026-11-30 — Milestone 5, step 2: the patient text agent and E7

**2026-11-30 · E7 · "not exercised" counted as a failure.** The first suite run showed E7 at 6/20 days on every
scenario. On the other 14 days Rosa was roomed within 5 minutes of arriving (a provider was free at 1:40 PM),
before her first text, so there was nothing to grade. Cause: the new grader marked those days as neither pass
nor fail, and the pooled "n/N days pass" count treats that as a miss. Fix: a day with no text from Rosa passes
and is listed as "not exercised", as X10 does. E7 then passes 20/20 on every scenario, and it is exercised on
about 6 days per scenario.

**2026-11-30 · E7 judge · reply assumed Rosa was a walk-in.** In the live check, the Opus judge marked the agent's
first Spanish reply "doesn't answer": it gave the walk-in range without knowing whether Rosa had an appointment.
Cause: neither the agent nor the judge was told the patient's visit type. Fix: both are now told walk-in or
appointment time, from the appointment book the clinic already has. The judge then passed the reply. A scheduled
patient (Grace) gets the scheduled-visit line.

## 2026-11-30 — Milestone 5, step 3: the exception agent

**2026-11-30 · self-test · Spanish read as "not clearly Spanish".** The new exception-agent self-test rejected a
good Spanish draft ("Llegó tarde a su cita. Le vamos a dar el próximo espacio libre."). Cause: the product's
language check counted "a" as an English word, though it is just as common in Spanish, so the score tied. Fix:
"a" removed from the English list and a few common Spanish words added. Safe either way (a rejected draft
falls back to the fixed text), but it would have thrown away good Spanish replies.

**2026-11-30 · live check · "la hora de su cita" blocked as a time.** One live Spanish draft fell back to the
fixed text because the number-word check blocks "hora". Cause: the list blocked the bare word ("hour") to stop
"una hora", which also blocked "the time of your appointment". Fix: block only phrases that give a duration
("una hora", "an hour", "horas", "hours").

## 2026-11-30 — Milestone 5, step 4: the audit agent

**2026-11-30 · suite · the audit never fired.** First version counted only walk-ins the desk had recorded as
roomed. The suite showed no score change at all, even on the understaffed day where 18% of walk-ins wait well
past their range. Cause: on that day walk-ins wait for hours, so by the time anyone is roomed the overs are old;
the ones still waiting, who are the overs, were invisible to the audit. Fix: a walk-in still waiting counts once
they are already past the top of their range. Even so it fires on 1 of 140 test days (4 with a looser trigger
of 2 overs, not adopted): the ranges are seldom too short on the tuning days, so a quiet audit is correct.

**2026-11-30 · live check · the model's arithmetic in a staff-facing reason.** The audit agent wrote "+15 min
would have covered all 3" for waits 23–24 min past the range, which is wrong. Staff decide on that line. Fix:
code now appends its own count ("Checked by code: +15 min would have brought 0 of 3 overs back within 10 min of
the top"), so the number staff rely on never comes from the model.

## 2026-11-30 — Milestone 5, step 5: edge cases X1–X9

**2026-11-30 · X3 · a zero on the page.** The new X3 check failed on every day: "Scheduled visits: running 0–15
min behind". Walk-in lines already read "under 10 min" for a zero low end, but the scheduled line didn't. Fix:
it now reads "running up to 15 min behind" ("va con hasta 15 min de retraso").

**2026-11-30 · X3 · the grader flagged "Updated 0 min ago".** After the wording fix, X3 still failed on the
freshness line SPEC requires word for word. Cause: my grader didn't strip the freshness line the way every other
wait-figure check does. Fix: it does now.

**2026-11-30 · X9 · delay texts weren't early.** On 10 of 20 understaffed days the first approved delay text went
out at 2:01–2:06 PM. Cause: the delay trigger waited for the page to say scheduled visits were 20+ min behind,
which takes about an hour, though the staffing gap is known at opening. Fix: being short-staffed also triggers
delay texts for patients due within 90 min. X9 then passed 20/20 (it is a hold-out check, so reported only).

**2026-11-30 · X1 · page said a wait after closing.** Before this step the director always told the guardrail
layer the clinic was open, so the page kept showing ranges after 5 PM. Found by reading the code while planning
X1, not by an eval; the new X1 check now guards it. Fix: closed outside hours, with Bessie's wording. Two hold-out days now count 2 fewer
patients in E1, those checked in after 5 PM, who see the closed page instead of a range.

## 2026-11-30 — E5 accepted as a finding

**2026-11-30 · E5 · measured the options; none reaches 70%.** On 20 days each (scratch copy, not committed):
assuming late booked patients stop coming after 10 min instead of 30 raised Luis 23% → 29% and Pat 49% → 53%
but broke E3 on walk-in rush days (3% → 6%, bar 5%); expecting 82% of booked patients to show changed almost
nothing; scoring the estimator's best guess instead of the range midpoint gave 46% / 57%; both together 52% / 61%,
still breaking E3. Even with Pat's on-time records the best guess wins only 57%, so the gap is not data entry:
visit lengths in the simulation are steady, so headcount × 15 ÷ providers is close to the best single guess.
Bessie accepted E5 as a reported finding: bar unchanged, shown failing, with that explanation on its eval card.

## 2026-11-30 — E6: planted bad entries

**2026-11-30 · E6 · "checked out, then roomed" went unflagged.** 3 of 13 planted "checked out while waiting"
entries were missed: when the desk then marked the patient roomed, the checkout-without-rooming rule stopped
firing and no rule looked at the order. Fix: a new "roomed after checkout" flag. Caught 80% → 84%.

**2026-11-30 · E6 · real patients dropped as "passed over".** 6 false alarms in 10 days, all real waiting patients
dropped from the estimate. Two causes in the passed-over rule (`active_waiting`): (1) an impossible "roomed before
check-in" entry counted as someone being roomed ahead; (2) a patient roomed *before* another even arrived (Mr. Chen,
30 min early, roomed at 1:54 PM; Grace checked in at 2:01 and was dropped at 2:05) counted as passing them over.
Cause (2) happened on ordinary days too, not only with plants. Fix: only a valid entry for someone roomed after the
patient checked in counts. False alarms 6 → 0 of 68; on the 7 kinds of day one more walk-in covered on rush days,
nothing else moved meaningfully.

**Open · E6 · someone checked in who isn't there.** The fixed rules miss 7 of 10 such plants within 30 min; caught
84% vs the 90% bar. A missing "I'm here" tap can't tell, since 1 in 5 real patients don't tap. This is where the
AI data-quality agent is meant to help; it is graded when the planted day is part of the recorded AI run.

## 2026-11-30 — Clarity pass and the final AI recording

**2026-11-30 · found by hand · decision cards showed raw log lines.** During the simplification walkthrough, How it works showed the run inspector's decision log ("3:05 PM guardrail: declined…") where the new decision cards should be. Cause: the new section reused an element id the inspector writes into, and a new function reused the inspector's function name. Fix: both renamed. Neither the self-test nor the click test looked at that section, so it was found by looking.

**2026-11-30 · demo re-recorded.** Kim goes quiet, seed 42, with the product AI agents: 157 test-actor calls, 33 product-agent calls, 1 judge call, all valid, $0 billed (14 min). G1–G5 pass; E7 1/1 (Opus judge passed Rosa's reply); E8 79/79; every persona as written. E4 on this day: 99% / 71%, below the bar as expected. Replay is exact.
