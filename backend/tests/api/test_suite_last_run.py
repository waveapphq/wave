"""A Suite's Last Run is the end time of a finished run (REQ-5.2.1.36)."""

from collections.abc import Generator
from typing import Any

import pytest

from wavecore.api.services.executions import _storage as exec_storage
from wavecore.api.services.suites import service as suite_service

STARTED = "2026-11-02T08:00:00+00:00"
ENDED = "2026-11-02T08:42:00+00:00"


@pytest.fixture(autouse=True)
def _no_runs() -> Generator[None, None, None]:
    exec_storage._clear_storage()
    yield
    exec_storage._clear_storage()


def _suite_run(suite_id: str, status: str, ended_at: str | None) -> None:
    record: dict[str, Any] = {
        "id": "33333333-3333-3333-3333-333333333333",
        "entity_type": "suite",
        "entity_id": suite_id,
        "name": "Last Run Suite",
        "status": status,
        "started_at": STARTED,
    }
    if ended_at is not None:
        record["ended_at"] = ended_at
    exec_storage._save_execution(record)
    exec_storage._execution_storage[record["id"]] = record


def _listed(suite_id: str) -> dict[str, Any]:
    (row,) = [s for s in suite_service.list_suites(per_page=100)["suites"] if s["id"] == suite_id]
    return dict(row)


class TestSuiteLastRun:
    """The list and the Suite read give the end time once a run ended, the start time before."""

    @pytest.mark.parametrize("status", ["passed", "failed", "stopped", "skipped"])
    def test_a_finished_run_gives_its_end_time(self, status: str) -> None:
        suite_id = suite_service.create_suite({"name": "Last Run Suite"})["id"]
        _suite_run(suite_id, status, ENDED)
        assert _listed(suite_id)["status"] == status

        listed = _listed(suite_id)["last_run"]

        assert listed == ENDED
        assert suite_service.get_suite(suite_id)["last_run"] == ENDED

    def test_a_running_run_gives_its_start_time(self) -> None:
        suite_id = suite_service.create_suite({"name": "Running Suite"})["id"]
        _suite_run(suite_id, "running", None)

        assert _listed(suite_id)["last_run"] == STARTED
        assert suite_service.get_suite(suite_id)["last_run"] == STARTED

    def test_a_suite_never_run_has_no_last_run(self) -> None:
        suite_id = suite_service.create_suite({"name": "Idle Suite"})["id"]

        assert _listed(suite_id)["last_run"] is None
