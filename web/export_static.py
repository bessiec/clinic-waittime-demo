"""Export the recorded AI day as a static site that runs in any browser, no server.

  python3 -m web.export_static      writes docs/ (GitHub Pages serves it as is)

It loads the recorded day through the same server code the app uses, then saves what
each screen asks for: one file per minute (desk, timeline, page), the phone for each
named patient in English and Spanish, the guided path's stops, every patient's log,
the test actors, the latest test run, and the fixed patient texts. The page runs the
clock itself (web/static/app.js, static mode). Not included: running other kinds of
day and opening saved test days, which need the local server."""
import json
import shutil
import sys

from clinic import config
from clinic.config import ROOT
from . import panes, tour
from .server import STATIC, Session, fixed_texts, suites_summary

OUT = ROOT / "docs"


def dump(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")))


def main():
    cfg = config.load()
    s = Session(cfg)
    s.start(None, None, "persona", demo=True)
    s.step(100000)
    if not s.done():
        sys.exit("the recorded day did not finish")
    data = OUT / "data"
    if data.exists():
        shutil.rmtree(data)
    info = dict(s.store.one("SELECT * FROM runs"))
    open_t, end = info["open_t"], s.now()
    first = s.state("maria", "en", end)
    pids = [c["pid"] for c in first["phone"]["choices"]]
    dump(data / "meta.json", {"meta": first["meta"], "scorecard": first["scorecard"], "finance": first["finance"],
                              "control": {k: first["control"][k] for k in ("source", "open_t", "close_t", "mode")},
                              "open_t": open_t, "end": end, "pids": pids,
                              "preview_t": min(max(open_t, s.cfg["ui"]["preview_time"] and
                                                   int(s.cfg["ui"]["preview_time"][:2]) * 60 + int(s.cfg["ui"]["preview_time"][3:])), end)})
    for t in range(open_t, end + 1):
        st = s.state("maria", "en", t)
        dump(data / "state" / f"{t}.json", {"control": {k: st["control"][k] for k in ("t", "time")},
                                            "staff": st["staff"], "observer": st["observer"]})
    for pid in pids:                     # the phone only changes when something happens: keep the changes
        for lang in ("en", "es"):
            last, keep = None, {}
            for t in range(open_t, end + 1):
                ph = panes.phone(s.store, t, pid, lang)
                if ph != last:
                    keep[t] = ph
                    last = ph
            dump(data / "phone" / f"{pid}-{lang}.json", keep)
    for r in s.store.rows("SELECT pid FROM patients"):
        dump(data / "patients" / f"{r['pid']}.json", panes.patient_log(s.store, r["pid"], end))
    dump(data / "stops.json", {"stops": tour.stops(s.store, cfg), "done": True})
    dump(data / "agents.json", s.agents())
    dump(data / "suites.json", suites_summary(limit=3))
    dump(data / "texts.json", fixed_texts())
    # the page itself, with static mode switched on
    for f in STATIC.iterdir():
        if f.is_file() and f.suffix in (".js", ".css", ".json"):
            shutil.copy(f, OUT / f.name)
    html = (STATIC / "index.html").read_text()
    html = html.replace('<script src="app.js"></script>', '<script>window.STATIC_DEMO = true;</script>\n<script src="app.js"></script>', 1)
    (OUT / "index.html").write_text(html)
    (OUT / ".nojekyll").write_text("")
    n = sum(1 for _ in data.rglob("*.json"))
    size = sum(p.stat().st_size for p in OUT.rglob("*") if p.is_file() and "images" not in p.parts)
    print(f"wrote {OUT.relative_to(ROOT)}/ : {n} data files, {size / 1e6:.1f} MB (minutes {open_t}–{end}, {len(pids)} patients' phones)")


if __name__ == "__main__":
    main()
