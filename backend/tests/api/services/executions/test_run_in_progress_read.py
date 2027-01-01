"""A page can ask if a run is in progress and if a start would be refused (REQ-5.2.1.28)."""

from collections.abc import Generator
from typing import Any
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from wavecore.api.services.executions import _storage as exec_storage
from wavecore.api.services.executions import service as execution_service
from wavecore.api.services.storage_paths import get_artifacts_storage_path
from wavecore.api.services.suites import service as suite_service
from wavecore.api.services.tests import service as test_service
from wavecore.api.services.workbench import _common as wb_common

TEST_ENV_ID = "env-test-00000000-0000-0000-0000-000000000001"
UNKNOWN_ID = "99999999-9999-4999-8999-999999999999"
ANOTHER_RUN = "Another run is in progress."
SESSION_ID = "live-session-1"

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
def _registries_and_inert_suite_driver() -> Generator[None, None, None]:
    """The run gate checks the Log Block; a Suite run stays as its start leaves it."""
    from wavecore.controls.registry import _registry, register_all_core_controls
    from wavecore.core.plugin_registry import clear_registry, register_plugin
    from wavecore.plugins.log import LogPlugin

    _registry.clear()
    register_all_core_controls(_registry)
    clear_registry()
    register_plugin(LogPlugin())
    with patch("wavecore.api.services.executions._sequential.start_sequential_execution"):
        yield
    clear_registry()
    _registry.clear()


@pytest.fixture
def client() -> TestClient:
    from wavecore.api.app import app

    return TestClient(app)


def _log_test(name: str = "Checked Test") -> str:
    created = test_service.create_test(
        {
            "name": name,
            "variables": {"tier": {"type": "integer", "value": 1}},
            "workflow": LOG_WORKFLOW,
        }
    )
    return str(created["id"])


def _suite(*test_ids: str) -> str:
    return str(suite_service.create_suite({"name": "Checked Suite", "tests": [*test_ids]})["id"])


def _workbench_run(status: str) -> None:
    """The user's Workbench session, its run in ``status``."""
    wb_common._workbench_sessions[SESSION_ID] = {
        "session_id": SESSION_ID,
        "status": status,
        "execution_id": None,
    }
    wb_common._user_active_session[wb_common.DEFAULT_USER_ID] = SESSION_ID


def _suite_run(status: str) -> str:
    """A tracked Suite run left in ``status``, with none of its Tests in the Workbench."""
    execution = execution_service.start_execution("suite", _suite(_log_test()), TEST_ENV_ID)
    record = exec_storage._execution_storage[execution["id"]]
    record["status"] = status
    exec_storage._save_execution(record)
    return str(execution["id"])


def _body(entity_type: str, entity_id: str, **extra: Any) -> dict[str, Any]:
    return {"type": entity_type, "id": entity_id, "environment_id": TEST_ENV_ID, **extra}


def _written() -> tuple[set[str], set[str], set[str], set[str]]:
    """What a start would add: executions, artifact folders, sessions and running tasks."""
    root = get_artifacts_storage_path()
    return (
        {record["id"] for record in exec_storage._load_all_executions()},
        {path.name for path in root.iterdir()} if root.exists() else set(),
        set(wb_common._workbench_sessions),
        set(wb_common._active_tasks),
    )


def _refusal(response: Any) -> tuple[int, str, str, Any]:
    error = response.json()["error"]
    return response.status_code, error["code"], error["message"], error["details"]


class TestTheRead:
    """GET /executions/in-progress says what the refusal of a start would say."""

    @pytest.mark.parametrize("kind", ["list-run", "workbench-run"])
    @pytest.mark.parametrize("status", ["running", "paused", "passed", "failed", "stopped"])
    def test_the_answer_is_the_one_a_start_gets(
        self, client: TestClient, kind: str, status: str
    ) -> None:
        test_id = _log_test("Started Next")
        if kind == "list-run":
            _suite_run(status)
        else:
            _workbench_run(status)
        going = status in ("running", "paused")

        response = client.get("/executions/in-progress")

        assert response.status_code == 200, response.text
        assert response.json()["success"] is True
        assert response.json()["data"] == {"in_progress": going}
        with patch("wavecore.api.services.workbench.service.start_workbench_run"):
            started = client.post("/executions", json=_body("test", test_id))
        assert (started.status_code == 409) is going

    def test_a_held_session_with_no_run_is_no_run(self, client: TestClient) -> None:
        from wavecore.api.services.workbench import ownership

        ownership.clear()
        ownership.claim("h1", "Holder One")
        try:
            response = client.get("/executions/in-progress")

            assert response.status_code == 200, response.text
            assert response.json()["data"] == {"in_progress": False}
        finally:
            ownership.clear()


class TestTheCheck:
    """POST /executions/check answers as the start would and starts nothing."""

    @pytest.mark.parametrize("entity_type", ["test", "suite"])
    def test_a_start_that_would_go_reads_ready_and_writes_nothing(
        self, client: TestClient, entity_type: str
    ) -> None:
        test_id = _log_test()
        entity_id = test_id if entity_type == "test" else _suite(test_id)
        before = _written()

        response = client.post("/executions/check", json=_body(entity_type, entity_id))

        assert response.status_code == 200, response.text
        assert response.json()["success"] is True
        assert response.json()["data"] == {"ready": True}
        assert _written() == before
        assert client.get("/executions").json()["data"] == []

    @pytest.mark.parametrize("held_status", ["running", "paused"])
    def test_another_run_refuses_the_check(self, client: TestClient, held_status: str) -> None:
        test_id = _log_test()
        _workbench_run(held_status)
        before = _written()

        response = client.post("/executions/check", json=_body("test", test_id))

        assert response.status_code == 409, response.text
        assert _refusal(response) == (409, "CONFLICT", ANOTHER_RUN, None)
        assert _written() == before

    @pytest.mark.parametrize(
        "case",
        [
            "no-type",
            "deleted-test",
            "deleted-environment",
            "test-with-no-block",
            "undeclared-variable",
            "pick-not-in-the-suite",
        ],
    )
    def test_the_refusal_is_the_one_the_start_gives(self, client: TestClient, case: str) -> None:
        test_id = _log_test()
        empty_test = test_service.create_test(
            {"name": "No Block", "workflow": {"nodes": [], "edges": []}}
        )
        bodies = {
            "no-type": {"id": test_id, "environment_id": TEST_ENV_ID},
            "deleted-test": _body("test", UNKNOWN_ID),
            "deleted-environment": {**_body("test", test_id), "environment_id": UNKNOWN_ID},
            "test-with-no-block": _body("test", str(empty_test["id"])),
            "undeclared-variable": _body("test", test_id, variables={"nope": 1}),
            "pick-not-in-the-suite": _body(
                "suite", _suite(test_id), selected_tests=[str(empty_test["id"])]
            ),
        }
        start = client.post("/executions", json=bodies[case])
        assert start.status_code in (400, 404), start.text
        before = _written()

        check = client.post("/executions/check", json=bodies[case])

        assert check.status_code == start.status_code, check.text
        assert _refusal(check) == _refusal(start)
        assert _written() == before
