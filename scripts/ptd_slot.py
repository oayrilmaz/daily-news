"""Allow a primary and at most one recovery attempt per eight-hour UTC window."""
import datetime as dt
import json
import os
from pathlib import Path
import re
import subprocess

UTC = dt.timezone.utc


def instant(value):
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00"))


def recovery_available(run_id, get, log):
    """Fail closed if we cannot establish that an automatic recovery remains."""
    result = get(f"/runs/{run_id}/attempts/1/jobs")
    if result["total_count"] != 1 or len(result["jobs"]) != 1:
        return False
    job = result["jobs"][0]
    if job["run_id"] != run_id or job["run_attempt"] != 1 or job["status"] != "completed":
        return False
    steps = [s for s in job["steps"] if
             s["name"] == "Research real events and independently review source evidence"]
    if len(steps) != 1:
        return False
    if steps[0]["conclusion"] == "skipped":
        return True  # Setup failed before the publisher started.
    if steps[0]["conclusion"] != "failure":
        return False
    # Only a standalone, timestamped marker is trusted. A missing log, a
    # test's prefixed output or a job interrupted mid-request is insufficient.
    marker = rb"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d+Z PTD scheduled recovery unused v1"
    try:
        return any(re.fullmatch(marker, line) for line in log(job["id"]).splitlines())
    except (subprocess.SubprocessError, OSError):
        # A denied or unavailable log is not proof of an unused paid round.
        print("Previous recovery receipt unavailable. No additional paid attempt.")
        return False


def choose(rows, run_id, now, *, published=(), attempt=1, previous=None, available=None):
    if not rows or len(rows) > 100:
        raise ValueError("Missing run history")
    utc = now.astimezone(UTC)
    start = utc.replace(hour=utc.hour // 8 * 8, minute=0, second=0, microsecond=0)
    current = next((r for r in rows if r["id"] == run_id), None)
    if current is None or current.get("run_attempt") != attempt:
        raise ValueError("Scheduled attempt is not yet listed")
    if current["event"] != "schedule" or current["head_branch"] != "main":
        return None
    # Publication can succeed even when the subsequent Pages build fails.
    # Manual editions also count here, including those preceding a delayed cron.
    if instant(current["created_at"]) < start or any(instant(t) >= start for t in published):
        return None

    others = [r for r in rows if r["id"] != run_id and r["event"] == "schedule"
              and r["head_branch"] == "main" and instant(r["created_at"]) >= start]
    # Only the oldest pending trigger runs. A later completed or active
    # trigger is never evidence that an earlier one should run again.
    if any(r["id"] > run_id and r["status"] not in ("queued", "pending", "waiting", "requested")
           for r in others):
        return None
    earlier = [r for r in others if r["id"] < run_id]
    if attempt == 1 and not earlier:
        return "primary"
    # An explicit GitHub rerun of the failed primary consumes the same
    # single recovery slot as the automatic backup. Verify attempt 1.
    if attempt == 2 and not earlier and previous and previous["id"] == run_id:
        earlier = [previous]
    elif attempt != 1:
        return None
    if len(earlier) != 1:
        return None
    first = earlier[0]
    if (first.get("run_attempt") == 1 and first["status"] == "completed"
            and first.get("conclusion") in ("failure", "timed_out")):
        if available is None or available(first["id"]):
            return "retry"
    return None


def job_log(api, job_id):
    # GitHub Actions logs include ANSI escape sequences. Capture them as bytes,
    # never print them; only the exact timestamped marker is interpreted.
    return subprocess.check_output(
        ["gh", "api", "--allow-escape-sequences", f"{api}/jobs/{int(job_id)}/logs"],
        timeout=30)


def skipped_note(now, published):
    utc = now.astimezone(UTC)
    start = utc.replace(hour=utc.hour // 8 * 8, minute=0, second=0, microsecond=0)
    count = sum(start <= instant(t) <= utc for t in published)
    if count:
        return f"Skipped. {count} reviewed article(s) already recorded in this window. No AI call."
    return "Skipped. No new article recorded in this window. The attempt was exhausted, superseded or expired. No AI call."


def main():
    mode = "manual"
    if os.environ["GITHUB_EVENT_NAME"] == "schedule":
        api = f'repos/{os.environ["GITHUB_REPOSITORY"]}/actions'
        run_id = int(os.environ["GITHUB_RUN_ID"])
        attempt = int(os.environ["GITHUB_RUN_ATTEMPT"])

        def get(path):
            return json.loads(subprocess.check_output(["gh", "api", api + path], timeout=30))

        def log(job_id):
            return job_log(api, job_id)

        history = get("/workflows/ptd-world-news.yml/runs?branch=main&event=schedule&per_page=100")
        previous = get(f"/runs/{run_id}/attempts/1") if attempt == 2 else None
        feed = json.loads(Path("data/ptd-ai-news.json").read_text(encoding="utf-8"))
        now = dt.datetime.now(UTC)
        mode = choose(history["workflow_runs"], run_id, now,
                      published=(x["published_at"] for x in feed["items"]),
                      attempt=attempt, previous=previous,
                      available=lambda first: recovery_available(first, get, log))
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as f:
        print("publish=" + str(bool(mode)).lower(), file=f)
    if mode in ("primary", "retry"):
        with open(os.environ["GITHUB_ENV"], "a", encoding="utf-8") as f:
            print("PTD_NEWS_PRIMARY=1" if mode == "primary" else "PTD_NEWS_BACKUP=1", file=f)
    note = ("News publishing attempt — " + mode + "." if mode else
            skipped_note(now, (x["published_at"] for x in feed["items"])))
    print(note)
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
        print(note, file=f)
    # Never report a spent, empty recovery window as a successful edition.
    if note.startswith("Skipped. No new article"):
        print("::error title=PTD Today did not publish in this window::" + note)
        raise SystemExit(1)


if __name__ == "__main__":
    main()
