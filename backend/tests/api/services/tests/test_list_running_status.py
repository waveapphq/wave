"""A Test's Tests list row reads running during any run of it (REQ-5.2.1.35)."""

from collections.abc import Generator
from datetime import UTC, datetime
from typing import Any

import pytest

from wavecore.api.services.executions import _storage as exec_storage
from wavecore.api.services.tests import service as test_service
from wavecore.api.services.workbench import _common as wb_common
from wavecore.api.services.workbench import service as wb_service

FINISHED_START = "2026-11-01T10:00:00+00:00"
FINISHED_END = "2026-11-01T10:05:00+00:00"
WORKBENCH_START = "2026-12-01T09:00:00+00:00"


@pytest.fixture(autouse=True)
def _no_runs() -> Generator[None, None, None]:
    exec_storage._clear_storage()
    wb_common._clear_sessions_sync()
    yield
    wb_common._clear_sessions_sync()


def _finished_tracked_run(test_id: str) -> None:
    record = {
        "id": "11111111-1111-1111-1111-111111111111",
        "entity_type": "test",
        "entity_id": test_id,
        "status": "passed",
        "started_at": FINISHED_START,
        "ended_at": FINISHED_END,
    }
    exec_storage._save_execution(record)
    exec_storage._execution_storage[record["id"]] = record


def _workbench_run(test_id: str, status: str) -> None:
    """A run from the Workbench's own Run: a session with no execution record."""
    wb_common._workbench_sessions["wb-session-1"] = {
        "session_id": "wb-session-1",
        "test_id": test_id,
        "status": status,
        "execution_id": None,
        "started_at": WORKBENCH_START,
    }
    wb_common._user_active_session[wb_common.DEFAULT_USER_ID] = "wb-session-1"


def _row(test_id: str) -> dict[str, Any]:
    rows = test_service.list_tests(per_page=100)["tests"]
    (row,) = [row for row in rows if row["id"] == test_id]
    return dict(row.get("metadata") or {})


class TestRunningDuringAWorkbenchRun:
    """The row reads running, with the start time, while a Workbench run is running or paused."""

    @pytest.mark.parametrize("status", ["running", "paused"])
    def test_a_run_test_reads_running_with_the_start_time(self, status: str) -> None:
        test_id = test_service.create_test({"name": "Workbench Running"})["id"]
        _finished_tracked_run(test_id)
        assert (_row(test_id)["status"], _row(test_id)["last_run"]) == ("passed", FINISHED_END)
        _workbench_run(test_id, status)

        row = _row(test_id)

        assert (row["status"], row["last_run"]) == ("running", WORKBENCH_START)

    @pytest.mark.parametrize("status", ["running", "paused"])
    def test_a_never_run_test_reads_running(self, status: str) -> None:
        test_id = test_service.create_test({"name": "Workbench First Run"})["id"]
        assert _row(test_id).get("status") in (None, "never_run")
        _workbench_run(test_id, status)

        row = _row(test_id)

        assert (row["status"], row["last_run"]) == ("running", WORKBENCH_START)

    def test_the_running_filter_holds_the_workbench_run(self) -> None:
        test_id = test_service.create_test({"name": "Workbench Filtered"})["id"]
        _workbench_run(test_id, "running")

        rows = test_service.list_tests(per_page=100, status=["running"])["tests"]

        assert [row["id"] for row in rows] == [test_id]

    def test_another_test_keeps_its_own_status(self) -> None:
        running_id = test_service.create_test({"name": "Workbench Busy"})["id"]
        idle_id = test_service.create_test({"name": "Workbench Idle"})["id"]
        _finished_tracked_run(idle_id)
        _workbench_run(running_id, "running")

        assert _row(idle_id)["status"] == "passed"

    @pytest.mark.parametrize("status", ["passed", "failed", "stopped"])
    def test_a_finished_workbench_run_no_longer_reads_running(self, status: str) -> None:
        test_id = test_service.create_test({"name": "Workbench Ended"})["id"]
        _finished_tracked_run(test_id)
        _workbench_run(test_id, status)

        assert _row(test_id)["status"] != "running"


class TestAfterAWorkbenchRunEnds:
    """The row shows a finished Workbench run's result and end time."""

    @pytest.mark.parametrize("aftermath", ["kept", "cleared", "replaced"])
    @pytest.mark.parametrize("history", ["never_run", "older_tracked_run"])
    @pytest.mark.parametrize("status", ["passed", "failed", "stopped"])
    def test_the_row_shows_the_result_and_the_end_time(
        self, status: str, history: str, aftermath: str
    ) -> None:
        test_id = test_service.create_test({"name": "Workbench Finished"})["id"]
        if history == "older_tracked_run":
            _finished_tracked_run(test_id)
            assert (_row(test_id)["status"], _row(test_id)["last_run"]) == ("passed", FINISHED_END)
        else:
            assert _row(test_id).get("status") in (None, "never_run")
        _workbench_run(test_id, "running")
        assert _row(test_id)["status"] == "running"

        wb_common._workbench_sessions["wb-session-1"]["status"] = status
        before = datetime.now(UTC).isoformat()
        wb_common._notify_terminal("wb-session-1", status)
        after = datetime.now(UTC).isoformat()
        if aftermath == "cleared":
            assert wb_service.clear_session_for_user() == {"cleared": True}
        elif aftermath == "replaced":
            _workbench_run(test_service.create_test({"name": "Workbench Next"})["id"], "running")

        row = _row(test_id)

        assert row["status"] == status
        assert before <= row["last_run"] <= after

    def test_a_newer_tracked_run_gives_the_row(self) -> None:
        test_id = test_service.create_test({"name": "Workbench Then Tracked"})["id"]
        _workbench_run(test_id, "running")
        wb_common._workbench_sessions["wb-session-1"]["status"] = "failed"
        wb_common._notify_terminal("wb-session-1", "failed")
        record = {
            "id": "33333333-3333-3333-3333-333333333333",
            "entity_type": "test",
            "entity_id": test_id,
            "status": "passed",
            "started_at": "2026-12-05T09:00:00+00:00",
            "ended_at": "2026-12-05T09:05:00+00:00",
        }
        exec_storage._save_execution(record)
        exec_storage._execution_storage[record["id"]] = record

        row = _row(test_id)

        assert (row["status"], row["last_run"]) == ("passed", "2026-12-05T09:05:00+00:00")


class TestRunningDuringATrackedRun:
    """A tracked run already reads running on its row."""

    def test_a_running_tracked_run_reads_running(self) -> None:
        test_id = test_service.create_test({"name": "Tracked Running"})["id"]
        record = {
            "id": "22222222-2222-2222-2222-222222222222",
            "entity_type": "test",
            "entity_id": test_id,
            "status": "running",
            "started_at": WORKBENCH_START,
        }
        exec_storage._save_execution(record)
        exec_storage._execution_storage[record["id"]] = record

        row = _row(test_id)

        assert (row["status"], row["last_run"]) == ("running", WORKBENCH_START)
