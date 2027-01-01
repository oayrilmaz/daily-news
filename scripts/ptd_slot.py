"""Allow one scheduled edition per Eastern date and verify its article count."""
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from zoneinfo import ZoneInfo

UTC = dt.timezone.utc
EASTERN = ZoneInfo("America/New_York")
TARGET = 10
# Allow for delayed runners and 23/25-hour days. These hints can reduce
# packet size or skip unchanged declined pairs, never grant another run.
MORNING_LOOKBACK = dt.timedelta(hours=30)


def instant(value):
    stamp = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    if stamp.tzinfo is None:
        raise ValueError("Missing publication timezone")
    return stamp


def detailed(row):
    """Older briefs remain readable but cannot satisfy the morning target."""
    paragraphs = row.get("paragraphs")
    why = row.get("why_it_matters")
    if not isinstance(why, str) or not why.strip() or not isinstance(paragraphs, list) or len(paragraphs) < 4:
        return False
    if not all(isinstance(p, dict) and isinstance(p.get("text"), str) and p["text"].strip()
               for p in paragraphs):
        return False
    return sum(len(p["text"].split()) for p in paragraphs) >= 180


def reviewed_article(row):
    if row.get('evidence') == 'source_review_v2':
        return True
    if row.get('evidence') != 'desk_review_v1':
        return False
    manifest = Path(__file__).with_name('ptd_desk_reviews.json')
    reviews = json.loads(manifest.read_text(encoding='utf-8'))
    raw = json.dumps(row, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    return reviews.get(row.get('id')) == hashlib.sha256(raw).hexdigest()


def daily_items(items, now):
    day = now.astimezone(EASTERN).date()
    return {row["id"]: row for row in items if
                row.get("type") == "ai_news" and row.get("publisher") == "PTD Today" and
                row.get("visibility") == "public" and row.get("edition") == "ptd_original_v1" and
                reviewed_article(row) and detailed(row) and
                instant(row["published_at"]) <= now and
                instant(row["published_at"]).astimezone(EASTERN).date() == day}


def daily_count(items, now):
    return len(daily_items(items, now))


def previous_edition(rows, run_id, now, items):
    """Audit yesterday once, independently of today's publishing allowance."""
    midnight = now.astimezone(EASTERN).replace(hour=0, minute=0, second=0, microsecond=0)
    first = min((row for row in rows if row["event"] == "schedule" and
                 row["head_branch"] == "main" and midnight <= instant(row["created_at"]) <= now),
                key=lambda row: row["id"], default=None)
    if not first or first["id"] != run_id or first["run_attempt"] != 1:
        return None
    # An Eastern day can be 23 or 25 hours. Use the actual local boundary.
    end = midnight.astimezone(UTC) - dt.timedelta(microseconds=1)
    count = daily_count(items, end)
    return end.astimezone(EASTERN).date(), count


def choose(rows, run_id, now, *, count, attempt=1):
    """Allow the first scheduled run only if no manual run already intervened.

    GitHub may deliver two triggers together, several hours late, or out of
    order. Count earlier triggers, including interrupted ones, without relying
    on a previous log being downloadable or on the job's final conclusion.
    The workflow serializes runs and checks out main before calling this.
    """
    if not rows or len(rows) > 100 or len({r["id"] for r in rows}) != len(rows):
        raise ValueError("Missing or ambiguous run history")
    start = now.astimezone(EASTERN).replace(hour=0, minute=0, second=0, microsecond=0)
    current = next((r for r in rows if r["id"] == run_id), None)
    if current is None or current.get("run_attempt") != attempt:
        raise ValueError("Scheduled attempt is not yet listed")
    if attempt != 1 or current["event"] != "schedule" or current["head_branch"] != "main":
        return None
    if not start <= instant(current["created_at"]) <= now or count >= TARGET:
        return None
    # A dispatch can restore an edition if GitHub never creates its morning
    # run. Don't spend again if the original or fallback arrives after that.
    # Explicit manual recovery itself is still allowed through main().
    for row in rows:
        if (row["id"] == run_id or row["head_branch"] != "main" or
                row["event"] not in ("schedule", "workflow_dispatch") or
                instant(row["created_at"]) < start):
            continue
        if row["id"] < run_id or row["event"] == "workflow_dispatch":
            return None
    return "primary"


def scheduled_history(api, run_id):
    # A newly queued run can take a moment to appear in the list.
    import time
    for delay in (0, 3, 8):
        if delay:
            time.sleep(delay)
        try:
            rows = json.loads(subprocess.check_output(
                ["gh", "api", api + "/workflows/ptd-world-news.yml/runs?branch=main&per_page=100"],
                timeout=30))["workflow_runs"]
            if any(r["id"] == run_id for r in rows):
                return rows
        except (subprocess.SubprocessError, OSError, ValueError, KeyError):
            continue
    raise RuntimeError("Cannot confirm the scheduled run budget")


_receipt = re.compile(rb"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d+Z) PTD held pairs v1 ([a-f0-9]{64}(?:,[a-f0-9]{64}){0,47})")
_production = re.compile(rb"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d+Z) ##\[group\]Run node scripts/ptd_verified_news\.mjs")


_service = re.compile(rb"(\S+) (?:##\[error\])?(Drafting|Source review) (HTTP [45][0-9]{2}\.|completed using direct evidence\.)")


def held_pairs(api, rows, run_id, now, *, request=None, service=None, lookback=dt.timedelta(hours=18)):
    """Collect opaque pair IDs and an optional packet size hint. This never grants a publishing slot."""
    def read(path):
        return subprocess.check_output(["gh", "api", "--allow-escape-sequences", api + path],
                                       stderr=subprocess.DEVNULL, timeout=6)
    get = request or read
    found = set()
    recent = now - lookback
    previous = []
    for r in rows:
        try:
            if (r.get("id") < run_id and r.get("status") == "completed" and
                    r.get("head_branch") == "main" and r.get("event") in ("schedule", "workflow_dispatch")
                    and r.get("run_attempt") == 1 and recent <= instant(r.get("created_at")) <= now):
                previous.append(r)
        except (ValueError, TypeError, AttributeError):
            continue
    for row in sorted(previous, key=lambda r: r["id"], reverse=True)[:4]:
        try:
            job, = json.loads(get(f'/runs/{int(row["id"])}/attempts/1/jobs'))["jobs"]
            if job["run_id"] != row["id"] or job["run_attempt"] != 1 or job["status"] != "completed":
                continue
            step, = [s for s in job["steps"] if s["name"] ==
                     "Research real events and independently review source evidence"]
            # A duplicate schedule has an explicit skipped research step.
            # Never infer a skip from a missing job, log or API response.
            if step["conclusion"] == "skipped" and row["event"] == "schedule":
                if service is not None:
                    service.append("skipped")
                continue
            if step["conclusion"] not in ("success", "failure"):
                continue
            start, end = instant(step["started_at"]), instant(step["completed_at"]) + dt.timedelta(seconds=1)
            live = False
            last = None
            for line in get(f'/jobs/{int(job["id"])}/logs').splitlines():
                # Step timestamps have one-second precision. Unit test output
                # can share the research start second on the hosted runner.
                launch = _production.fullmatch(line)
                if launch and start <= instant(launch[1].decode()) < end:
                    live = True
                    continue
                if not live:
                    continue
                status = _service.match(line)
                if status and start <= instant(status[1].decode()) < end:
                    if status[3].startswith((b"HTTP 429.", b"HTTP 413.")):
                        last = "small"
                    elif status[3].startswith(b"HTTP"):
                        last = "held"
                    else:
                        last = "normal"
                match = _receipt.fullmatch(line)
                if match and start <= instant(match[1].decode()) < end:
                    found.update(match[2].decode().split(","))
            # Last live API response only. This can reduce the payload
            # of a future eligible run, never authorize another request.
            if service is not None and last:
                service.append(last)
        except (subprocess.SubprocessError, OSError, ValueError, KeyError, TypeError, AttributeError):
            # An unavailable log can only affect discovery, never the review or request budget.
            continue
    return sorted(found)[:384]


def verify_count(items, now):
    """The delivery check handles public pages. Fail partial editions even on a no-op."""
    day = now.astimezone(EASTERN).date().isoformat()
    if os.environ.get("PTD_NEWS_SLOT") != day:
        raise SystemExit("Eastern publication date changed before verification.")
    count = daily_count(items, now)
    note = f"{day} Eastern. {count}/{TARGET} detailed source-reviewed articles in main."
    if count < TARGET:
        note += f" Shortfall of {TARGET-count}."
    print(note)
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
        print(note, file=f)
    if count < TARGET:
        print("::error title=PTD Today below daily goal::" + note)
        raise SystemExit(1)


def main():
    rows = None
    scheduled = os.environ["GITHUB_EVENT_NAME"] == "schedule"
    if not scheduled and os.environ["GITHUB_EVENT_NAME"] != "workflow_dispatch":
        raise SystemExit("Expected the morning schedule or a manual dispatch.")
    api = f'repos/{os.environ["GITHUB_REPOSITORY"]}/actions'
    run_id = int(os.environ["GITHUB_RUN_ID"])
    try:
        rows = scheduled_history(api, run_id)
    except RuntimeError:
        if scheduled:
            raise
        print("Pair history unavailable for this manual scan.")
    now = dt.datetime.now(UTC)
    day = now.astimezone(EASTERN).date()
    feed = json.loads(Path("data/ptd-ai-news.json").read_text(encoding="utf-8"))
    today = daily_items(feed["items"], now)
    count = len(today)
    # Fourteen named beats in the current catalogue, plus Other news.
    # An unclassified item should never fill a missing beat.
    topics = {row["category"] for row in today.values()} - {"Other news"}
    if scheduled:
        mode = choose(rows, run_id, now, count=count, attempt=int(os.environ["GITHUB_RUN_ATTEMPT"]))
    else:
        mode = "manual" if count < TARGET else None
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as f:
        print("publish=" + str(bool(mode)).lower(), file=f)
    if mode:
        service = []
        held = held_pairs(api, rows or [], run_id, now, service=service, lookback=MORNING_LOOKBACK)
        print(f"Loaded {len(held)} recently held source pairs for this scan.")
        with open(os.environ["GITHUB_ENV"], "a", encoding="utf-8") as f:
            if next((s for s in service if s != "skipped"), None) == "small":
                print("Using a smaller evidence packet after the last service restriction.")
                print("PTD_NEWS_COMPACT=1", file=f)
            if held:
                print("PTD_HELD_PAIRS=" + ",".join(held), file=f)
            print(f"PTD_NEWS_SLOT={day}", file=f)
            if scheduled:
                print("PTD_NEWS_PRIMARY=1", file=f)
    note = (f"{day} Eastern. {count}/{TARGET} detailed source-reviewed articles in main. "
            f"{max(0,TARGET-count)} still needed. {len(topics)} named topics covered. ")
    note += (f"Running {mode}." if mode else "Skipping a completed, duplicate or expired slot. No AI call.")
    print(note)
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
        closed = previous_edition(rows, run_id, now, feed["items"]) if scheduled else None
        if closed:
            date, total = closed
            message = f"{date} Eastern closed with {total}/{TARGET} detailed source-reviewed articles in main."
            if total < TARGET:
                message += f" Shortfall of {TARGET-total}."
                print("::warning title=PTD Today missed daily goal::" + message)
            else:
                print(message)
            print(message + "\n", file=f)
        print(note, file=f)
    if not mode and count < TARGET:
        print("::error title=PTD Today below daily goal::" + note)
        raise SystemExit(1)


if __name__ == "__main__":
    if sys.argv[1:] == ["--verify-count"]:
        data = json.loads(Path("data/ptd-ai-news.json").read_text(encoding="utf-8"))
        verify_count(data["items"], dt.datetime.now(UTC))
    elif len(sys.argv) == 1:
        main()
    else:
        raise SystemExit("Usage: ptd_slot.py [--verify-count]")
