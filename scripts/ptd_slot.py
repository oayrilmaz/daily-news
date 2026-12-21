"""Choose one scheduled run per 8-hour UTC window, without a write token or a paid call."""
import datetime as dt
import json
import os
import subprocess

UTC = dt.timezone.utc


def choose(rows, run_id, now):
    if not rows or len(rows)>100:
        raise ValueError("Missing run history")
    start=now.astimezone(UTC).replace(hour=(now.astimezone(UTC).hour//8)*8,minute=0,second=0,microsecond=0)
    def created(row):
        return dt.datetime.fromisoformat(row["created_at"].replace("Z","+00:00"))
    this=next((r for r in rows if r["id"]==run_id),None)
    if this is None:
        raise ValueError("Current scheduled run is not yet listed")
    if created(this)<start or this.get('run_attempt',1)>1:
        return False
    # Never repeat a failed edition automatically, even when it published nothing.
    # If two pending runs are reordered by GitHub, only the earliest ID can pay.
    for r in rows:
        if r["id"]==run_id or r["event"]!="schedule" or r["head_branch"]!="main":
            continue
        if created(r)<start:
            continue
        if r["id"]<run_id or r["status"]=="completed":
            return False
    return True


def main():
    allowed=True
    if os.environ["GITHUB_EVENT_NAME"]=="schedule":
        repo=os.environ["GITHUB_REPOSITORY"]
        url=f"repos/{repo}/actions/workflows/ptd-world-news.yml/runs?branch=main&event=schedule&per_page=100"
        history=json.loads(subprocess.check_output(["gh","api",url],timeout=30))
        allowed=choose(history["workflow_runs"],int(os.environ["GITHUB_RUN_ID"]),dt.datetime.now(UTC))
    with open(os.environ["GITHUB_OUTPUT"],"a",encoding="utf-8") as f:
        print("publish="+str(allowed).lower(),file=f)
    if not allowed:
        print("This window already has a scheduled run or this trigger has expired. No AI calls.")
        with open(os.environ["GITHUB_STEP_SUMMARY"],"a",encoding="utf-8") as f:
            print("Backup skipped. No additional publishing attempt or AI call.",file=f)


if __name__=="__main__":
    main()
