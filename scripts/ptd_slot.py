"""Allow a primary and at most one recovery attempt per eight-hour UTC window."""
import datetime as dt
import json
import os
from pathlib import Path
import subprocess

UTC = dt.timezone.utc


def instant(value):
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00"))


def choose(rows, run_id, now, *, published=(), attempt=1, previous=None):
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
        return "retry"
    return None


def main():
    mode = "manual"
    if os.environ["GITHUB_EVENT_NAME"] == "schedule":
        api = f'repos/{os.environ["GITHUB_REPOSITORY"]}/actions'
        run_id = int(os.environ["GITHUB_RUN_ID"])
        attempt = int(os.environ["GITHUB_RUN_ATTEMPT"])

        def get(path):
            return json.loads(subprocess.check_output(["gh", "api", api + path], timeout=30))

        history = get("/workflows/ptd-world-news.yml/runs?branch=main&event=schedule&per_page=100")
        previous = get(f"/runs/{run_id}/attempts/1") if attempt == 2 else None
        feed = json.loads(Path("data/ptd-ai-news.json").read_text(encoding="utf-8"))
        mode = choose(history["workflow_runs"], run_id, dt.datetime.now(UTC),
                      published=(x["published_at"] for x in feed["items"]),
                      attempt=attempt, previous=previous)
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as f:
        print("publish=" + str(bool(mode)).lower(), file=f)
    if mode == "retry":
        with open(os.environ["GITHUB_ENV"], "a", encoding="utf-8") as f:
            print("PTD_NEWS_BACKUP=1", file=f)
    note = ("News publishing attempt — " + mode + "." if mode else
            "Window already covered, exhausted or expired. No additional AI call.")
    print(note)
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
        print(note, file=f)


if __name__ == "__main__":
    main()
