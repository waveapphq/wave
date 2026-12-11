"""MCP start_execution during a run answers the one-run sentence (REQ-5.2.7.10)."""

from typing import Any
from unittest.mock import patch

import pytest

from tests.mcp.entity_support import create_test_entity
from wavecore.api.exceptions import ConflictException
from wavecore.api.services.workbench import _common as wb_common
from wavecore.api.services.workbench import ownership

TEST_ENVIRONMENT_ID = "env-test-00000000-0000-0000-0000-000000000001"
ANOTHER_RUN = "Another run is in progress. Wait for it to end or stop it, then run again."


@pytest.fixture(autouse=True)
def _run_isolation(
    seed_registries: None,
    clear_execution_state: None,
    mock_workbench_start: Any,
    mock_sequential_start: Any,
) -> Any:
    """Registries seeded, executions isolated, engine and driver inert, slot free."""
    ownership.clear()
    with patch.object(ownership, "_emit"):
        yield
    ownership.clear()


def _suite(name: str) -> str:
    from wavecore.api.services.suites import service as suite_service

    test = create_test_entity(f"{name} Member")
    return str(suite_service.create_suite({"name": name, "tests": [test["id"]]})["id"])


def _stored_executions() -> dict[str, Any]:
    from wavecore.api.services.executions import _storage as exec_storage

    return exec_storage._execution_storage


def _start(entity_type: str, ref: str) -> dict[str, Any]:
    from wavecore.mcp.tools import run as run_tools

    return run_tools.start_execution(entity_type, ref, TEST_ENVIRONMENT_ID, client_name="claude")


class TestStartDuringATrackedRun:
    """A Suite run in progress refuses the assistant's next start with the one sentence."""

    @pytest.mark.parametrize("held_status", ["running", "paused"])
    @pytest.mark.parametrize("entity_type", ["test", "suite"])
    def test_the_tool_error_is_the_sentence(self, entity_type: str, held_status: str) -> None:
        from wavecore.api.services.executions import _storage as exec_storage

        first = _start("suite", _suite("Running Suite"))["execution_id"]
        exec_storage._execution_storage[first]["status"] = held_status
        refs = {"test": create_test_entity("Second Test")["id"], "suite": _suite("Second Suite")}
        before = set(_stored_executions())

        with pytest.raises(ConflictException) as exc_info:
            _start(entity_type, refs[entity_type])

        assert exc_info.value.message == ANOTHER_RUN
        assert set(_stored_executions()) == before


class TestStartDuringAWorkbenchRun:
    """A Workbench run running or paused refuses the assistant's start with the one sentence."""

    @pytest.mark.parametrize("held_status", ["running", "paused"])
    @pytest.mark.parametrize("entity_type", ["test", "suite"])
    def test_the_tool_error_is_the_sentence(self, entity_type: str, held_status: str) -> None:
        wb_common._workbench_sessions["live-session-1"] = {
            "session_id": "live-session-1",
            "status": held_status,
            "execution_id": None,
        }
        wb_common._user_active_session[wb_common.DEFAULT_USER_ID] = "live-session-1"
        refs = {"test": create_test_entity("Held Test")["id"], "suite": _suite("Held Suite")}

        with pytest.raises(ConflictException) as exc_info:
            _start(entity_type, refs[entity_type])

        assert exc_info.value.message == ANOTHER_RUN
        assert _stored_executions() == {}
