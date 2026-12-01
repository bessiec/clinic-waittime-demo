# Clinic Wait Time Demo

**A friendly wait time for patients, and a friendly path when something goes wrong.**

A product prototype for a small walk-in clinic's wait-time page and texts, tested in a simulated clinic before any real patient sees it. Simulated receptionists and patients with real-life habits play out whole afternoons, AI helpers work behind the scenes with hard limits, and automated checks (evals) grade every promise the product makes.

![The guided path: seven stops through one recorded afternoon](docs/images/guided-path.png)

*The guided "Watch a day play out", one stop every few seconds: a normal minute, the receptionist falling behind, people here but not on her list, an urgent text, a Spanish-speaking patient, a late arrival, and how it's checked.*

It's a portfolio piece and a learning exercise from [a Claude Academy course](https://anthropic.skilljar.com/ai-fluency-for-builders). **Everything is simulated with synthetic data:** no real patients, phone numbers or texts, and no medical advice or triage anywhere.

## The product thinking in four points

1. **The risk is the people feeding it, not the math.** Wait-time tools break when a busy front desk falls behind. So the page shows an honest range ("about 25–50 min", never one number) with when it was last updated, and says "please call the clinic" when the desk's records are too old or incomplete to trust.
2. **Different patients need different answers, and everyone has to be able to read them.** Walk-ins see a range; booked patients see how far behind the schedule is. The answer fits a small phone screen, at about a 6th-grade reading level, in English and Spanish.
3. **Trust over precision.** The failure that matters most is false reassurance: telling someone a wait that turns out too short. No triage, never anything that discourages urgent care, and a person approves anything that moves someone in line.
4. **Test it in a simulated clinic first.** Something like a digital twin of a clinic afternoon: AI-played staff and patients who make realistic mistakes, and evals run on 140 simulated afternoons, to find failures cheaply and safely before an alpha with real users.

## Watch it (about 4 minutes)

Needs Python 3 (built on 3.14). Nothing to install.

```sh
python3 -m web
```

Open http://127.0.0.1:8000 and press **Watch a day play out**. A short guided path walks through one recorded afternoon: a normal minute, the receptionist falling behind and the page saying "please call", an urgent text getting the fixed emergency reply, a Spanish-speaking patient, and a late patient whose suggestion the desk must approve. The recording replays for free, with no AI calls.

Three screens tell the story:

**1. The clinic:** the patient's phone, the front desk, and what the patient sees when something goes wrong.

![The clinic: the patient's phone next to what the product is](docs/images/first-screen.png)

![When something goes wrong: the exact message a patient sees in each case](docs/images/when-something-goes-wrong.png)

**2. How it works:** what's AI and what's plain code, how much each part may do on its own, and the big decisions behind the design, with what each one cost.

![How it works: how a day flows, and how much each part may do on its own](docs/images/how-it-works.png)

**3. Evals:** the safety promises (kept on all 140 days), the accuracy goals (including the misses and what was decided about each), whether it helped, and the real bugs the tests caught.

![Evals: safety promises kept on all 140 simulated days](docs/images/evals.png)

Under **More**: the simulated people (test actors) and a run inspector with the raw logs for any day.

## What held, and what didn't

**Held on all 140 simulated afternoons:**

- all five safety promises, including the fixed emergency reply, no wait time from stale data, and no one moved in line without approval;
- the range covered the real wait 84% of the time (goal: 80%);
- someone was told a wait that turned out much too short only 3% of the time (goal: 5% or less).

**Still short of the goal,** shown on the Evals screen rather than hidden:

- **Beating a receptionist's single guess.** A receptionist counting the room often lands closer than the middle of the product's range. That's expected: the product gives a range on purpose, and in a simulated clinic with steady visits a headcount is hard to beat. It's kept as a finding instead of lowering the bar.
- **Knowing exactly when to stop showing a time** on the hardest day, when the receptionist goes quiet during a rush. It's right most of the time, but not yet 9 times in 10.
- **Catching every bad entry planted in the desk's records.** Most are caught. Spotting someone checked in who isn't actually there takes judgment, which is a job for an AI helper.

It shows how the product behaves when the people feeding it are imperfect. It can't show how accurate it would be in a real clinic: visit lengths and arrivals follow published averages, not one clinic's records, and money figures are modeled. No front-desk worker, clinician or patient has used it yet. That's what an alpha with real users is for.

## For developers

```sh
python3 -m evals            # 7 kinds of day x 20 patient mixes, about a minute
python3 -m evals --quick    # a quick check
python3 -m web --selftest   # checks every screen through the web API
python3 -m evals.demo_run   # record the AI day again (uses the Claude Code CLI)
```

- **Safety-critical parts are plain code:** the wait estimate, the safety rules on every message, and the urgent-symptom check with its fixed reply.
- **AI helpers can only flag, suggest or answer inside checks written in code.** Simulated people and product AI helpers never share a prompt or an AI call, so the demo isn't grading its own homework.
- Every run starts from a fixed number, so any day replays exactly. Python standard library, SQLite and plain JavaScript. Thresholds live in [config/thresholds.toml](config/thresholds.toml).

More: [SPEC.md](SPEC.md) (the build spec and every eval), [HOW_IT_WORKS.md](HOW_IT_WORKS.md) (each part in a few sentences), [FAILURE_LOG.md](FAILURE_LOG.md) (every problem the tests caught, and the fix).
