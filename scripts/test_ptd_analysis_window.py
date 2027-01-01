"""Offline tests for a once-per-day scenario request after healthy access."""
import datetime as dt
import json
import sys
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parent))
from ptd_analysis_window import available
from ptd_slot import held_pairs


def check():
    now=dt.datetime(2026,12,27,17,tzinfo=dt.timezone.utc)
    job=dict(id=1,status="completed",run_attempt=1,event="schedule",
             head_branch="main",created_at="2026-12-27T16:05:20Z")
    for result in (["normal"],[],["small"],["held"]):
        def read(api,rows,identifier,clock,service,lookback):
            assert rows == [job]
            assert lookback == dt.timedelta(hours=24)
            service.extend(result)
        assert available("repo",[job],now,3,read=read) == (result==["normal"])
    def unexpected(*args,**kwargs):
        raise AssertionError("Should not read logs")
    for row in [{**job,"run_attempt":2},{**job,"head_branch":"test"},
                {**job,"status":"in_progress"},{**job,"event":"pull_request"},
                {**job,"created_at":"2026-12-25T16:05:20Z"}]:
        assert not available("repo",[row],now,3,read=unexpected)
    # The analysis run may start late after a daylight-time morning edition.
    # Exercise the real log parser while keeping article pair hints at 18 h.
    morning = {**job,"created_at":"2026-07-01T11:17:00Z"}
    published = dt.datetime.fromisoformat("2026-07-01T11:17:00+00:00")
    research = dict(name="Research real events and independently review source evidence",
                    conclusion="success", started_at="2026-07-01T11:18:00Z",completed_at="2026-07-01T11:22:00Z")
    records = json.dumps({"jobs":[dict(id=99,run_id=1,run_attempt=1,status="completed",steps=[research])]}).encode()
    log = (b"2026-07-01T11:18:00.001Z ##[group]Run node scripts/ptd_verified_news.mjs\n"
           b"2026-07-01T11:21:00.010Z Source review completed using direct evidence.\n")
    with patch("ptd_slot.subprocess.check_output",side_effect=[records,log,records,log]) as get:
        late = published+dt.timedelta(hours=19)
        assert held_pairs("repo",[morning],3,late)==[] and get.call_count==0
        assert available("repo",[morning],late,3)
        assert available("repo",[morning],published+dt.timedelta(hours=24),3)
        assert get.call_count==4
    assert not available("repo",[morning],published+dt.timedelta(hours=24,seconds=1),3,read=unexpected)
    backup = {**morning,"id":2,"created_at":"2026-07-01T14:43:00Z"}
    def job_info(conclusion):
        return json.dumps({"jobs":[dict(id=100,run_id=2,run_attempt=1,status="completed",
                                  steps=[{**research,"conclusion":conclusion}])]}).encode()
    skip = job_info("skipped")
    blocked = log + b"2026-07-01T11:21:01.100Z ##[error]Drafting HTTP 429.\n"
    for payload,expected in ((log,True),(blocked,False),(b"",False)):
        with patch("ptd_slot.subprocess.check_output",side_effect=[skip,records,payload]) as get:
            assert available("repo",[morning,backup],late,3)==expected
            assert get.call_count==3
    for rows, replies in (([backup],[skip]),([morning,backup],[b"{}"]),
                          ([morning,backup],[job_info("failure"),b""])):
        with patch("ptd_slot.subprocess.check_output",side_effect=replies):
            assert not available("repo",rows,late,3)
    print("Scenario scheduling and outage checks passed.")


if __name__ == "__main__":
    check()
