"""Offline tests for a once-per-day scenario request after healthy access."""
import datetime as dt
import sys
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parent))
from ptd_analysis_window import available


def check():
    now=dt.datetime(2026,12,27,17,tzinfo=dt.timezone.utc)
    job=dict(id=1,status="completed",run_attempt=1,event="schedule",
             head_branch="main",created_at="2026-12-27T16:05:20Z")
    for result in (["normal"],[],["small"],["held"]):
        def read(api,rows,identifier,clock,service):
            assert rows == [job]
            service.extend(result)
        assert available("repo",[job],now,3,read=read) == (result==["normal"])
    def unexpected(*args,**kwargs):
        raise AssertionError("Should not read logs")
    for row in [{**job,"run_attempt":2},{**job,"head_branch":"test"},
                {**job,"status":"in_progress"},{**job,"event":"pull_request"},
                {**job,"created_at":"2026-12-25T16:05:20Z"}]:
        assert not available("repo",[row],now,3,read=unexpected)
    print("Scenario scheduling and outage checks passed.")


if __name__ == "__main__":
    check()
