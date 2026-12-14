"""Copy ForexFactory's weekly calendar into data/news.json for the page.

The feed has no CORS header, so a browser on github.io cannot read it directly. A GitHub Action
(.github/workflows/news.yml) runs this every hour; the page reads the JSON from this repo.
Only High and Medium impact events are kept. The file is rewritten only when the events change,
so `updated` = when the calendar last changed (the feed changes at least weekly).
Runs with the standard library only:  python tools/fetch_news.py
"""
import datetime
import json
import pathlib
import sys
import time
import urllib.error
import urllib.request

URL = "https://nfs.faireconomy.media/ff_calendar_thisweek.json"
OUT = pathlib.Path(__file__).resolve().parent.parent / "data" / "news.json"
KEEP = {"High": "H", "Medium": "M"}


def fetch():
    """The feed answers 429 when asked too often (GitHub runners share IPs): wait and retry a few times."""
    req = urllib.request.Request(URL, headers={"User-Agent": "smc-desk-news/1.0"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as e:
            code = getattr(e, "code", None)
            print(f"attempt {attempt + 1}: {e}")
            if code is not None and code != 429 and code < 500:
                break
            time.sleep(60 * (attempt + 1))
    return None


def main():
    raw = fetch()
    if raw is None:
        print("::warning::calendar feed unavailable - kept the old data/news.json")   # not a failure: next hour retries
        return
    events = []
    for e in raw:
        imp = KEEP.get(e.get("impact"))
        if not imp:
            continue
        t = int(datetime.datetime.fromisoformat(e["date"]).timestamp())
        events.append({"t": t, "cur": e.get("country", ""), "title": e.get("title", ""), "impact": imp,
                       "fc": e.get("forecast", ""), "prev": e.get("previous", "")})
    events.sort(key=lambda x: (x["t"], x["cur"], x["title"]))
    if not events:
        sys.exit("feed returned no high/medium events - keeping the old file")
    old = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {}
    if old.get("events") == events:
        print(f"unchanged ({len(events)} events)")
        return
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps({"updated": int(time.time()), "source": "ForexFactory", "events": events},
                              ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"wrote {len(events)} events")


if __name__ == "__main__":
    main()
