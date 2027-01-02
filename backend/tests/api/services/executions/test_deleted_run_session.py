"""A deleted run takes the Workbench session that names it along (REQ-3.2.1.1)."""

import asyncio
from collections.abc import AsyncIterator, Generator
from typing import Any

import httpx
import pytest

from wavecore.api.services.environments import service as environment_service
from wavecore.api.services.executions import _storage as exec_storage
from wavecore.api.services.regressions import service as regression_service
from wavecore.api.services.suites import service as suite_service
from wavecore.api.services.tests import service as test_service
from wavecore.api.services.workbench import _common as wb_common

WAIT_SECONDS = 10

LOG_WORKFLOW: dict[str, Any] = {
    "nodes": [
        {
            "id": "log",
            "type": "workflowNode",
            "position": {"x": 100, "y": 100},
            "data": {
                "label": "Say Hello",
                "elementType": "log",
                "nodeType": "plugin",
                "version": "1.0.0",
                "config": {"values": {"message": "hello", "level": "INFO"}},
            },
        }
    ],
    "edges": [{"id": "to-log", "source": "start-node", "target": "log"}],
}


@pytest.fixture(autouse=True)
def _log_plugin_and_controls() -> Generator[None, None, None]:
    """The run gate and the engine need the Log block and the controls."""
    from wavecore.controls.registry import _registry, register_all_core_controls
    from wavecore.core.plugin_registry import clear_registry, register_plugin
    from wavecore.plugins.log import LogPlugin

    _registry.clear()
    register_all_core_controls(_registry)
    clear_registry()
    register_plugin(LogPlugin())
    yield
    clear_registry()
    _registry.clear()


@pytest.fixture
async def http() -> AsyncIterator[httpx.AsyncClient]:
    from wavecore.api.app import app

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        yield client


@pytest.fixture
def environment_id() -> str:
    return str(environment_service.create_environment("Deleted Run Environment")["id"])


def _log_test(name: str) -> str:
    return str(test_service.create_test({"name": name, "workflow": LOG_WORKFLOW})["id"])


async def _session_ended(session_id: str) -> None:
    await asyncio.wait_for(wb_common._active_tasks[session_id], timeout=WAIT_SECONDS)


async def _ended_tracked_run(http: httpx.AsyncClient, test_id: str, environment_id: str) -> str:
    """A run of one Test from the Tests list, over with no Workbench open."""
    body = {"type": "test", "id": test_id, "environment_id": environment_id}
    response = await http.post("/executions", json=body)
    assert response.status_code == 201, response.text
    execution_id = str(response.json()["data"]["id"])
    await _session_ended(execution_id)
    assert exec_storage._execution_storage[execution_id]["status"] == "passed"
    return execution_id


async def _ended_run_of_two_tests(
    http: httpx.AsyncClient, entity_type: str, environment_id: str
) -> tuple[str, str]:
    """A Suite or Regression run that ended, with the Test it ran last."""
    tests = [_log_test("First In Suite"), _log_test("Last In Suite")]
    entity = suite_service.create_suite({"name": "Two Tests", "tests": tests})
    if entity_type == "regression":
        entity = regression_service.create_regression(
            {"name": "One Suite", "suites": [entity["id"]]}
        )
    body = {"type": entity_type, "id": entity["id"], "environment_id": environment_id}
    response = await http.post("/executions", json=body)
    assert response.status_code == 201, response.text
    execution_id = str(response.json()["data"]["id"])
    for _ in range(WAIT_SECONDS * 100):
        if exec_storage._execution_storage[execution_id]["status"] != "running":
            break
        await asyncio.sleep(0.01)
    assert exec_storage._execution_storage[execution_id]["status"] == "passed"
    return execution_id, tests[-1]


async def _held_session(http: httpx.AsyncClient) -> dict[str, Any] | None:
    """The session the Workbench reads when it opens."""
    response = await http.get("/workbench/session")
    assert response.status_code == 200, response.text
    session: dict[str, Any] | None = response.json()["data"]
    return session


class TestDeletingARun:
    async def test_the_session_that_names_it_goes_with_it(
        self, http: httpx.AsyncClient, environment_id: str
    ) -> None:
        execution_id = await _ended_tracked_run(http, _log_test("Run Deleted"), environment_id)
        held = await _held_session(http)
        assert held is not None
        assert (held["execution_id"], held["status"]) == (execution_id, "passed")

        deleted = await http.delete(f"/executions/{execution_id}")
        assert deleted.status_code == 204, deleted.text

        assert await _held_session(http) is None
        ended = await http.get(f"/workbench/{execution_id}/status")
        assert ended.status_code == 200, ended.text
        assert ended.json()["data"] == {
            "session_id": execution_id,
            "status": "passed",
            "current_block": None,
            "progress": None,
            "warnings": None,
            "scoped_result": None,
        }

    @pytest.mark.parametrize("entity_type", ["suite", "regression"])
    async def test_a_suite_or_regression_run_leaves_the_workbench_no_session(
        self, http: httpx.AsyncClient, environment_id: str, entity_type: str
    ) -> None:
        execution_id, last_test = await _ended_run_of_two_tests(http, entity_type, environment_id)
        own_tests = [
            session["test_id"]
            for session in wb_common._workbench_sessions.values()
            if session.get("parent_execution_id") == execution_id
        ]
        assert own_tests[-1] == last_test
        assert await _held_session(http) is None

        deleted = await http.delete(f"/executions/{execution_id}")
        assert deleted.status_code == 204, deleted.text

        assert await _held_session(http) is None

    async def test_a_session_that_names_another_run_stays(
        self, http: httpx.AsyncClient, environment_id: str
    ) -> None:
        test_id = _log_test("Run Twice")
        first = await _ended_tracked_run(http, test_id, environment_id)
        second = await _ended_tracked_run(http, test_id, environment_id)

        deleted = await http.delete(f"/executions/{first}")
        assert deleted.status_code == 204, deleted.text

        held = await _held_session(http)
        assert held is not None
        assert (held["execution_id"], held["test_id"]) == (second, test_id)

    async def test_the_session_of_a_workbench_run_stays(
        self, http: httpx.AsyncClient, environment_id: str
    ) -> None:
        execution_id = await _ended_tracked_run(http, _log_test("Run Tracked"), environment_id)
        body = {"test_id": _log_test("Run In Workbench"), "environment_id": environment_id}
        started = await http.post("/workbench/run", json=body)
        assert started.status_code == 200, started.text
        session_id = started.json()["data"]["session_id"]
        await _session_ended(session_id)

        deleted = await http.delete(f"/executions/{execution_id}")
        assert deleted.status_code == 204, deleted.text

        held = await _held_session(http)
        assert held is not None
        assert (held["session_id"], held["execution_id"]) == (session_id, None)
