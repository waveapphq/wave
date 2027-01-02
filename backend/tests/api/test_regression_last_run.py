"""A Regression's Last Run is the end time of a finished run (REQ-5.2.1.37)."""

from collections.abc import Generator
from typing import Any

import pytest

from wavecore.api.services.executions import _storage as exec_storage
from wavecore.api.services.regressions import service as regression_service

STARTED = "2026-11-03T08:00:00+00:00"
ENDED = "2026-11-03T09:15:00+00:00"


@pytest.fixture(autouse=True)
def _no_runs() -> Generator[None, None, None]:
    exec_storage._clear_storage()
    yield
    exec_storage._clear_storage()


def _regression_run(regression_id: str, status: str, ended_at: str | None) -> None:
    record: dict[str, Any] = {
        "id": "44444444-4444-4444-4444-444444444444",
        "entity_type": "regression",
        "entity_id": regression_id,
        "name": "Last Run Regression",
        "status": status,
        "started_at": STARTED,
    }
    if ended_at is not None:
        record["ended_at"] = ended_at
    exec_storage._save_execution(record)
    exec_storage._execution_storage[record["id"]] = record


def _listed(regression_id: str) -> dict[str, Any]:
    rows = regression_service.list_regressions(per_page=100)["regressions"]
    (row,) = [r for r in rows if r["id"] == regression_id]
    return dict(row)


class TestRegressionLastRun:
    """The list and the Regression read give the end time once a run ended."""

    @pytest.mark.parametrize("status", ["passed", "failed", "stopped"])
    def test_a_finished_run_gives_its_end_time(self, status: str) -> None:
        regression_id = regression_service.create_regression({"name": "Last Run Regression"})["id"]
        _regression_run(regression_id, status, ENDED)
        assert _listed(regression_id)["status"] == status

        listed = _listed(regression_id)["last_run"]

        assert listed == ENDED
        assert regression_service.get_regression(regression_id)["last_run"] == ENDED

    def test_a_skipped_run_gives_its_end_time(self) -> None:
        regression_id = regression_service.create_regression({"name": "Skipped Regression"})["id"]
        _regression_run(regression_id, "skipped", ENDED)
        assert (
            exec_storage._execution_storage["44444444-4444-4444-4444-444444444444"]["status"]
            == "skipped"
        )

        listed = _listed(regression_id)["last_run"]

        assert listed == ENDED
        assert regression_service.get_regression(regression_id)["last_run"] == ENDED

    def test_a_running_run_gives_its_start_time(self) -> None:
        regression_id = regression_service.create_regression({"name": "Running Regression"})["id"]
        _regression_run(regression_id, "running", None)

        assert _listed(regression_id)["last_run"] == STARTED
        assert regression_service.get_regression(regression_id)["last_run"] == STARTED
