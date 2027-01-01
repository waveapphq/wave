"""What the Workbench is told about a run: whose it is, and nothing of an unmirrored one."""

from collections.abc import Generator
from typing import Any
from unittest.mock import Mock, patch

import pytest
from fastapi.testclient import TestClient

from tests.mcp.entity_support import create_test_entity
from tests.workbench_support import drop_run
from wavecore.api.services.executions import service as execution_service
from wavecore.api.services.workbench import _common as wb_common
from wavecore.api.services.workbench import ownership
from wavecore.api.services.workbench import service as workbench_service

TEST_ENVIRONMENT_ID = "env-test-00000000-0000-0000-0000-000000000001"
CREATE_TASK = "wavecore.api.services.workbench.service.asyncio.create_task"


@pytest.fixture(autouse=True)
def _run_isolation(
    seed_registries: None, clear_execution_state: None
) -> Generator[None, None, None]:
    """Registries seeded, executions and sessions isolated, the slot free."""
    ownership.clear()
    with patch.object(ownership, "_emit"):
        yield
    ownership.clear()


@pytest.fixture
def client() -> TestClient:
    from wavecore.api.app import app

    return TestClient(app)


def _assistant_run(test_id: str) -> dict[str, Any]:
    """A run started over MCP, staged for real with its Blocks never executed."""
    from wavecore.mcp.tools import run as run_tools

    with patch(CREATE_TASK, side_effect=drop_run, return_value=Mock()):
        return run_tools.start_execution(
            "test", test_id, TEST_ENVIRONMENT_ID, client_name="claude-code", session_id="s1"
        )


def _list_run(test_id: str) -> str:
    """A run a person started from a list, staged the same way."""
    with patch(CREATE_TASK, side_effect=drop_run, return_value=Mock()):
        execution = execution_service.start_execution("test", test_id, TEST_ENVIRONMENT_ID)
    return str(execution["id"])


def _workbench_run(test_id: str) -> str:
    """A run a person started on the canvas, staged the same way."""
    with patch(CREATE_TASK, side_effect=drop_run, return_value=Mock()):
        started = workbench_service.start_workbench_run(test_id, TEST_ENVIRONMENT_ID)
    return str(started["session_id"])


def _announced(client: TestClient) -> Any:
    return client.get("/workbench/ownership").json()["data"]["run"]


def _session(client: TestClient) -> Any:
    return client.get("/workbench/session").json()["data"]


class TestWhoseRunItIs:
    """The announced run and the session name the execution and who started it."""

    def test_an_assistants_run(self, client: TestClient) -> None:
        test = create_test_entity("Assistant Run")

        started = _assistant_run(test["id"])

        assert started["mirrored"] is True
        assert _announced(client) == {
            "session_id": started["execution_id"],
            "test_id": test["id"],
            "test_name": "Assistant Run",
            "environment_id": TEST_ENVIRONMENT_ID,
            "environment_name": "Test Environment",
            "status": "running",
            "execution_id": started["execution_id"],
            "started_by": "assistant",
        }
        assert _session(client)["started_by"] == "assistant"

    def test_a_persons_run_from_a_list(self, client: TestClient) -> None:
        test = create_test_entity("List Run")

        execution_id = _list_run(test["id"])

        run = _announced(client)
        assert run["session_id"] == execution_id
        assert (run.get("execution_id"), run.get("started_by")) == (execution_id, "person")
        assert _session(client)["started_by"] == "person"

    def test_a_persons_run_on_the_canvas(self, client: TestClient) -> None:
        test = create_test_entity("Canvas Run")

        session_id = _workbench_run(test["id"])

        run = _announced(client)
        assert run["session_id"] == session_id
        assert run.get("started_by") == "person"
        assert run["execution_id"] is None
        assert _session(client)["started_by"] == "person"


class TestAnUnmirroredRunIsNotAnnounced:
    """A run that could not borrow the session shows nowhere in the Workbench."""

    def test_beside_the_assistants_own_watched_change(self, client: TestClient) -> None:
        test = create_test_entity("Beside A Change")
        ownership.claim("s1", "claude-code (MCP)", "mcp")

        started = _assistant_run(test["id"])

        assert started["status"] == "running"
        assert started["mirrored"] is False
        assert _announced(client) is None

    def test_beside_a_persons_unsaved_work(self, client: TestClient) -> None:
        test = create_test_entity("Beside Unsaved Work")
        ownership.claim("h1", "Holder One")
        ownership.set_holder_dirty("h1", True)

        started = _assistant_run(test["id"])

        assert started["mirrored"] is False
        assert wb_common._workbench_sessions[started["execution_id"]]["status"] == "running"
        assert _announced(client) is None

    def test_a_mirrored_run_after_an_unmirrored_one_is_announced(self, client: TestClient) -> None:
        test = create_test_entity("Mirrored Again")
        ownership.claim("h1", "Holder One")
        ownership.set_holder_dirty("h1", True)
        first = _assistant_run(test["id"])["execution_id"]
        assert _announced(client) is None
        wb_common._workbench_sessions[first]["status"] = "passed"
        wb_common._notify_terminal(first, "passed")
        ownership.set_holder_dirty("h1", False)

        second = _assistant_run(test["id"])

        assert second["mirrored"] is True
        assert _announced(client)["session_id"] == second["execution_id"]
