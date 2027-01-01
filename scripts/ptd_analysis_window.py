"""Reserve the original once-daily analysis slot only when API access is healthy."""
import datetime as dt
import json
import os
from pathlib import Path
import subprocess
import sys
from zoneinfo import ZoneInfo

sys.path.insert(0,str(Path(__file__).resolve().parent))
from ptd_slot import held_pairs, instant

EASTERN = ZoneInfo("America/New_York")
# With one Eastern morning edition, the overnight analysis run can arrive
# over 18 hours later in summer. Keep the last day of service evidence only.
SERVICE_WINDOW = dt.timedelta(hours=24)


def available(api, rows, now, run_id, *, read=held_pairs):
    # Only inspect the existing production evidence. Never probe the model
    # as a health check. Empty but successful reviews count as working access.
    recent = [r for r in rows if r["head_branch"] == "main" and
              r["event"] in ("schedule","workflow_dispatch") and
              now - SERVICE_WINDOW <= instant(r["created_at"]) <= now]
    if not recent or any(r["status"] != "completed" for r in recent):
        return False
    # An idle backup does not supersede the latest actual publisher result.
    # Missing evidence, quota failures and reruns still close the window.
    for row in sorted(recent, key=lambda r:r["id"], reverse=True)[:3]:
        if row.get("run_attempt") != 1:
            return False
        signals = []
        read(api, [row], run_id, now, service=signals, lookback=SERVICE_WINDOW)
        if signals != ["skipped"]:
            return signals == ["normal"]
    return False


def main():
    api = "repos/" + os.environ["GITHUB_REPOSITORY"] + "/actions"
    now = dt.datetime.now(dt.timezone.utc)
    today = now.astimezone(EASTERN).date().isoformat()
    if (Path("analysis/editions")/(today+".json")).exists():
        print("This Eastern date already has an analysis edition.")
        return
    path = api + "/workflows/ptd-world-news.yml/runs?branch=main&per_page=20"
    recent = json.loads(subprocess.check_output(["gh","api",path],timeout=20))["workflow_runs"]
    if not available(api, recent, now, int(os.environ["GITHUB_RUN_ID"])):
        print("::warning::Analysis held. No recent confirmation of healthy publisher access. No API call.")
        return
    with open(os.environ["GITHUB_OUTPUT"],"a",encoding="utf-8") as out:
        print("ready=true",file=out)


if __name__ == "__main__":
    main()
