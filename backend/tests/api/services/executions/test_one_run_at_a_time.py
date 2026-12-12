"""No second run starts while a run of the same user is in progress (REQ-5.2.7.10)."""

from collections.abc import Generator
from typing import Any
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from wavecore.api.services.executions import _storage as exec_storage
from wavecore.api.services.executions import service as execution_service
from wavecore.api.services.regressions import service as regression_service
from wavecore.api.services.storage_paths import get_artifacts_storage_path
from wavecore.api.services.suites import service as suite_service
from wavecore.api.services.tests import service as test_service
from wavecore.api.services.workbench import _common as wb_common
from wavecore.api.services.workbench import service as workbench_service

TEST_ENV_ID = "env-test-00000000-0000-0000-0000-000000000001"
ANOTHER_RUN = "Another run is in progress. Wait for it to end or stop it, then run again."

LOG_WORKFLOW: dict[str, Any] = {
    "nodes": [
        {
            "id": "node-log-1",
            "type": "workflowNode",
            "position": {"x": 100, "y": 100},
            "data": {
                "label": "Say Hello",
                "elementType": "log",
                "nodeType": "plugin",
                "version": "1.0.0",
                "config": {"values": {"message": "hello"}},
            },
        }
    ],
    "edges": [{"id": "edge-start-node-log-1", "source": "start-node", "target": "node-log-1"}],
}


@pytest.fixture(autouse=True)
def _registries_and_inert_runners() -> Generator[None, None, None]:
    """The run gate checks the Log block; the engine and the sequential driver stay inert."""
    from wavecore.controls.registry import _registry, register_all_core_controls
    from wavecore.core.plugin_registry import clear_registry, register_plugin
    from wavecore.plugins.log import LogPlugin

    _registry.clear()
    register_all_core_controls(_registry)
    clear_registry()
    register_plugin(LogPlugin())
    with (
        patch.object(workbench_service, "start_workbench_run") as workbench_start,
        patch("wavecore.api.services.executions._sequential.start_sequential_execution"),
    ):
        workbench_start.return_value = {
            "session_id": "mock-session",
            "status": "running",
            "websocket_topic": "workbench:mock-session",
            "warnings": [],
        }
        yield
    clear_registry()
    _registry.clear()


@pytest.fixture
def client() -> TestClient:
    from wavecore.api.app import app

    return TestClient(app)


def _entities() -> dict[str, str]:
    """One Test, a Suite holding it and a Regression holding the Suite."""
    test = test_service.create_test({"name": "One Run Test", "workflow": LOG_WORKFLOW})
    suite = suite_service.create_suite({"name": "One Run Suite", "tests": [test["id"]]})
    regression = regression_service.create_regression(
        {"name": "One Run Regression", "suites": [suite["id"]]}
    )
    return {"test": test["id"], "suite": suite["id"], "regression": regression["id"]}


def _start(client: TestClient, entity_type: str, entity_id: str) -> Any:
    body = {"type": entity_type, "id": entity_id, "environment_id": TEST_ENV_ID}
    return client.post("/executions", json=body)


def _tracked_run(entity_type: str, entity_id: str, status: str) -> str:
    """A tracked run of the entity, started through the service and left in ``status``."""
    execution = execution_service.start_execution(entity_type, entity_id, TEST_ENV_ID)
    record = exec_storage._execution_storage[execution["id"]]
    record["status"] = status
    exec_storage._save_execution(record)
    return str(execution["id"])


def _workbench_run(status: str) -> None:
    """A Workbench run of the user, with no execution record, in ``status``."""
    wb_common._workbench_sessions["live-session-1"] = {
        "session_id": "live-session-1",
        "status": status,
        "execution_id": None,
    }
    wb_common._user_active_session[wb_common.DEFAULT_USER_ID] = "live-session-1"


def _execution_ids() -> set[str]:
    return {record["id"] for record in exec_storage._load_all_executions()}


def _artifact_dirs() -> set[str]:
    root = get_artifacts_storage_path()
    return {p.name for p in root.iterdir()} if root.exists() else set()


ENTITY_TYPES = ["test", "suite", "regression"]


class TestRefusedWhileATrackedRunIsInProgress:
    """A tracked run running or paused refuses every start, before anything is written."""

    @pytest.mark.parametrize("held_status", ["running", "paused"])
    @pytest.mark.parametrize("entity_type", ENTITY_TYPES)
    def test_a_second_start_is_refused_with_the_sentence(
        self, client: TestClient, entity_type: str, held_status: str
    ) -> None:
        ids = _entities()
        first = _tracked_run("suite", ids["suite"], held_status)
        assert exec_storage._execution_storage[first]["status"] == held_status
        before = (_execution_ids(), _artifact_dirs())

        response = _start(client, entity_type, ids[entity_type])

        assert response.status_code == 409
        assert response.json()["error"]["message"] == ANOTHER_RUN
        after = (_execution_ids(), _artifact_dirs())
        assert after == before
        assert exec_storage._execution_storage[first]["status"] == held_status


class TestRefusedWhileAWorkbenchRunIsInProgress:
    """A Workbench run running or paused refuses every start, before anything is written."""

    @pytest.mark.parametrize("held_status", ["running", "paused"])
    @pytest.mark.parametrize("entity_type", ENTITY_TYPES)
    def test_a_start_is_refused_with_the_sentence(
        self, client: TestClient, entity_type: str, held_status: str
    ) -> None:
        ids = _entities()
        _workbench_run(held_status)
        assert workbench_service.get_session_for_user()["status"] == held_status

        response = _start(client, entity_type, ids[entity_type])

        assert response.status_code == 409
        assert response.json()["error"]["message"] == ANOTHER_RUN
        assert _execution_ids() == set()
        assert _artifact_dirs() == set()
        assert wb_common._workbench_sessions["live-session-1"]["status"] == held_status


class TestStartedWhenNoRunIsInProgress:
    """A finished run or an idle held Workbench slot is not a run in progress."""

    @pytest.mark.parametrize("entity_type", ENTITY_TYPES)
    def test_a_start_after_a_finished_tracked_run_is_accepted(
        self, client: TestClient, entity_type: str
    ) -> None:
        ids = _entities()
        first = _tracked_run("suite", ids["suite"], "passed")

        response = _start(client, entity_type, ids[entity_type])

        assert response.status_code == 201
        assert _execution_ids() == {first, response.json()["data"]["id"]}

    @pytest.mark.parametrize("entity_type", ENTITY_TYPES)
    def test_a_start_with_an_idle_held_workbench_slot_is_accepted(
        self, client: TestClient, entity_type: str
    ) -> None:
        ids = _entities()
        _workbench_run("passed")

        response = _start(client, entity_type, ids[entity_type])

        assert response.status_code == 201
        assert _execution_ids() == {response.json()["data"]["id"]}
