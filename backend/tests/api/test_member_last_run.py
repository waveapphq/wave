"""The rows of the Suite and Regression pages show each member's last status and last run."""

from collections.abc import Generator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.last_run_support import store_run
from wavecore.api.services.executions import _storage as exec_storage
from wavecore.api.services.regressions import service as regression_service
from wavecore.api.services.suites import service as suite_service
from wavecore.api.services.tests import service as test_service
from wavecore.api.services.workbench import _common as wb_common

STATUSES = ["running", "passed", "failed", "stopped", "skipped"]
WORKBENCH_START = "2026-12-01T09:00:00+00:00"


@pytest.fixture(autouse=True)
def _no_runs() -> Generator[None, None, None]:
    exec_storage._clear_storage()
    wb_common._clear_sessions_sync()
    yield
    exec_storage._clear_storage()
    wb_common._clear_sessions_sync()


@pytest.fixture
def client() -> TestClient:
    from wavecore.api.app import app

    return TestClient(app)


def _last_run(metadata: dict[str, Any]) -> tuple[Any, Any]:
    return metadata.get("status"), metadata.get("last_run")


def _listed(client: TestClient, test_id: str) -> tuple[Any, Any]:
    """A Test's status and last run on the Tests list."""
    (row,) = [row for row in client.get("/tests").json()["data"] if row["id"] == test_id]
    return _last_run(row["metadata"])


def _workbench_run(test_id: str) -> None:
    """A run from the Workbench's own Run: a session with no execution record."""
    wb_common._workbench_sessions["wb-session-1"] = {
        "session_id": "wb-session-1",
        "test_id": test_id,
        "status": "running",
        "execution_id": None,
        "started_at": WORKBENCH_START,
    }
    wb_common._user_active_session[wb_common.DEFAULT_USER_ID] = "wb-session-1"


class TestTheTestsOfASuite:
    """Each Test row reads as on the Tests list (REQ-5.2.1.36)."""

    @pytest.fixture
    def members(self) -> tuple[str, str, str]:
        """A Suite with two Tests: the Suite's id, the Test a run is stored for, the idle one."""
        run_id = test_service.create_test({"name": "Member Run", "metadata": {"tags": ["api"]}})[
            "id"
        ]
        idle_id = test_service.create_test({"name": "Member Idle"})["id"]
        suite = suite_service.create_suite({"name": "Members", "tests": [run_id, idle_id]})
        return suite["id"], run_id, idle_id

    @staticmethod
    def _metadata(client: TestClient, suite_id: str) -> dict[str, dict[str, Any]]:
        response = client.get(f"/suites/{suite_id}/tests")
        assert response.status_code == 200, response.json()
        return {row["id"]: row["metadata"] for row in response.json()["data"]}

    @pytest.mark.parametrize("status", STATUSES)
    def test_a_row_shows_the_status_and_last_run_of_the_latest_run(
        self, client: TestClient, members: tuple[str, str, str], status: str
    ) -> None:
        suite_id, run_id, idle_id = members
        last_run = store_run("test", run_id, status)
        assert _listed(client, run_id) == (status, last_run)

        metadata = self._metadata(client, suite_id)

        assert _last_run(metadata[run_id]) == (status, last_run)
        assert metadata[run_id]["tags"] == ["api"]
        assert _last_run(metadata[idle_id]) == _listed(client, idle_id)
        stored = test_service.get_test(run_id)
        assert stored is not None
        assert _last_run(stored["metadata"]) == (None, None)

    def test_a_row_reads_running_during_a_workbench_run(
        self, client: TestClient, members: tuple[str, str, str]
    ) -> None:
        suite_id, run_id, _idle_id = members
        _workbench_run(run_id)
        assert _listed(client, run_id) == ("running", WORKBENCH_START)

        metadata = self._metadata(client, suite_id)

        assert _last_run(metadata[run_id]) == ("running", WORKBENCH_START)

    def test_a_row_shows_the_result_of_a_finished_workbench_run(
        self, client: TestClient, members: tuple[str, str, str]
    ) -> None:
        suite_id, run_id, _idle_id = members
        _workbench_run(run_id)
        wb_common._workbench_sessions["wb-session-1"]["status"] = "failed"
        wb_common._notify_terminal("wb-session-1", "failed")
        listed = _listed(client, run_id)
        assert listed[0] == "failed"
        assert listed[1] > WORKBENCH_START

        metadata = self._metadata(client, suite_id)

        assert _last_run(metadata[run_id]) == listed


class TestTheSuitesOfARegression:
    """Each Suite row carries what the Suites list shows (REQ-5.2.1.37)."""

    @staticmethod
    def _rows(client: TestClient, regression_id: str) -> dict[str, dict[str, Any]]:
        response = client.get(f"/regressions/{regression_id}/suites")
        assert response.status_code == 200, response.json()
        return {row["id"]: row for row in response.json()["data"]}

    @pytest.mark.parametrize("status", STATUSES)
    def test_a_row_shows_the_description_status_last_run_and_dates(
        self, client: TestClient, status: str
    ) -> None:
        ran = suite_service.create_suite({"name": "Suite Run", "description": "Nightly checks"})
        idle = suite_service.create_suite({"name": "Suite Idle"})
        regression = regression_service.create_regression(
            {"name": "Holds Suites", "suites": [ran["id"], idle["id"]]}
        )
        last_run = store_run("suite", ran["id"], status)
        read = suite_service.get_suite(ran["id"])
        assert read is not None
        assert (read["status"], read["last_run"]) == (status, last_run)

        rows = self._rows(client, regression["id"])

        fields = ("description", "status", "last_run", "created_at", "updated_at")
        assert {field: rows[ran["id"]].get(field) for field in fields} == {
            "description": "Nightly checks",
            "status": status,
            "last_run": last_run,
            "created_at": ran["created_at"],
            "updated_at": ran["updated_at"],
        }
        assert (rows[idle["id"]]["status"], rows[idle["id"]]["last_run"]) == ("never_run", None)
        assert rows[idle["id"]]["description"] == ""
