"""A Workbench start is refused between two Tests of a running Suite (REQ-5.2.7.10)."""

import asyncio
import contextlib
import copy
from collections.abc import AsyncIterator, Awaitable, Callable, Generator
from typing import Any
from unittest.mock import patch

import httpx
import pytest

from wavecore.api.services.environments import service as environment_service
from wavecore.api.services.executions import _sequential
from wavecore.api.services.executions import _storage as exec_storage
from wavecore.api.services.regressions import service as regression_service
from wavecore.api.services.suites import service as suite_service
from wavecore.api.services.tests import service as test_service
from wavecore.api.services.workbench import _common as wb_common
from wavecore.api.services.workbench import service as workbench_service

ANOTHER_RUN = "Another run is in progress."
WAIT_SECONDS = 10


def _log_node(node_id: str) -> dict[str, Any]:
    return {
        "id": node_id,
        "type": "workflowNode",
        "position": {"x": 100, "y": 100},
        "data": {
            "label": node_id,
            "elementType": "log",
            "nodeType": "plugin",
            "version": "1.0.0",
            "config": {"values": {"message": "hello", "level": "INFO"}},
        },
    }


def _flow(*nodes: dict[str, Any]) -> dict[str, Any]:
    edges = [{"id": f"to-{n['id']}", "source": "start-node", "target": n["id"]} for n in nodes]
    return {"nodes": list(nodes), "edges": edges}


def _definition(name: str) -> dict[str, Any]:
    return {
        "name": name,
        "description": "",
        "tags": [],
        "inputs": [],
        "outputs": [],
        "dependencies": {"functions": [], "plugins": []},
        "workflow": _flow(_log_node("inner-log")),
    }


def _function_node() -> dict[str, Any]:
    return {
        "id": "fn",
        "type": "workflowNode",
        "position": {"x": 300, "y": 100},
        "data": {
            "label": "fn",
            "elementType": "function",
            "nodeType": "function",
            "version": "1.0.0",
            "functionLifecycle": "local",
            "localDefinition": _definition("body"),
            "config": {"values": {}, "profileBindings": [], "outputBindings": {}},
        },
    }


OPENED_WORKFLOW = _flow(_log_node("say"), _function_node())
DEBUG = {"pause_on_first_block": False, "pause_on_errors": True}

# What each way to start a run from the Workbench adds to the plain Run request.
TEST_STARTS: dict[str, dict[str, Any]] = {
    "run": {},
    "run-with-runtime-options": {"debug_options": DEBUG, "log_level": "DEBUG"},
    "debug": {"breakpoints": [], "debug_options": DEBUG},
    "run-current": {"single_node_id": "say"},
    "run-from-here": {"start_node_id": "say"},
    "script-editor-run": {
        "single_node_id": "say",
        "block_draft": True,
        "workflow": OPENED_WORKFLOW,
        "variables": {},
    },
    "function-run": {"scope_mode": "function", "scoped_function_node_id": "fn"},
    "function-debug": {
        "scope_mode": "function",
        "scoped_function_node_id": "fn",
        "breakpoints": [],
        "debug_options": DEBUG,
    },
    "run-current-in-a-function": {"single_node_id": "inner-log", "function_path": ["fn"]},
}
STARTS = [*TEST_STARTS, "library-function-run"]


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
    return str(environment_service.create_environment("Gap Environment")["id"])


class Gap:
    """Holds a Suite or Regression run after its first Test, before the next one starts."""

    def __init__(self) -> None:
        self.reached = asyncio.Event()
        self.release = asyncio.Event()

    def holding(self, build: Callable[..., Any]) -> Callable[..., Any]:
        def build_held(*args: Any, **kwargs: Any) -> Callable[..., Awaitable[dict[str, Any]]]:
            run_test = build(*args, **kwargs)
            started: list[str] = []

            async def held(entry: dict[str, Any]) -> dict[str, Any]:
                if started:
                    self.reached.set()
                    await self.release.wait()
                started.append(entry["run_id"])
                result: dict[str, Any] = await run_test(entry)
                return result

            return held

        return build_held


@contextlib.asynccontextmanager
async def _held_gap() -> AsyncIterator[Gap]:
    gap = Gap()
    with patch.object(_sequential, "_build_run_test", gap.holding(_sequential._build_run_test)):
        try:
            yield gap
        finally:
            gap.release.set()
            others = asyncio.all_tasks() - {asyncio.current_task()}
            if others:
                await asyncio.wait(others, timeout=WAIT_SECONDS)


def _two_tests_in(entity_type: str) -> str:
    """A Suite of two Log Tests, or a Regression holding that Suite."""
    tests = [
        test_service.create_test({"name": name, "workflow": _flow(_log_node("log"))})["id"]
        for name in ("First Of Two", "Second Of Two")
    ]
    suite = suite_service.create_suite({"name": "Two Tests", "tests": tests})
    if entity_type == "suite":
        return str(suite["id"])
    regression = regression_service.create_regression(
        {"name": "One Suite", "suites": [suite["id"]]}
    )
    return str(regression["id"])


async def _start_tracked(
    http: httpx.AsyncClient, entity_type: str, entity_id: str, environment_id: str
) -> str:
    body = {"type": entity_type, "id": entity_id, "environment_id": environment_id}
    response = await http.post("/executions", json=body)
    assert response.status_code == 201, response.text
    return str(response.json()["data"]["id"])


async def _workbench_start(
    http: httpx.AsyncClient, start: str, environment_id: str
) -> httpx.Response:
    """Start a run the way the Workbench does, on entities made for it."""
    if start == "library-function-run":
        created = await http.post("/functions", json=_definition("library_body"))
        assert created.status_code == 201, created.text
        body = {"version": "1.0.0", "environment_id": environment_id}
        return await http.post(f"/functions/{created.json()['data']['id']}/run", json=body)
    opened = test_service.create_test(
        {"name": "Opened In The Workbench", "workflow": copy.deepcopy(OPENED_WORKFLOW)}
    )
    body = {"test_id": opened["id"], "environment_id": environment_id, **TEST_STARTS[start]}
    return await http.post("/workbench/run", json=body)


async def _ended(execution_id: str) -> str:
    """The run's status once it is no longer in progress."""
    for _ in range(WAIT_SECONDS * 100):
        status = str(exec_storage._execution_storage[execution_id]["status"])
        if status != "running":
            return status
        await asyncio.sleep(0.01)
    return "running"


def _test_run_statuses(execution_id: str) -> list[str]:
    state = exec_storage._get_runtime_state(execution_id)
    assert state is not None
    return sorted(run["status"] for run in state["runs"].values())


async def _refused_in_the_gap(
    http: httpx.AsyncClient, entity_type: str, start: str, environment_id: str
) -> None:
    entity_id = _two_tests_in(entity_type)
    async with _held_gap() as gap:
        execution_id = await _start_tracked(http, entity_type, entity_id, environment_id)
        await asyncio.wait_for(gap.reached.wait(), timeout=WAIT_SECONDS)
        assert exec_storage._execution_storage[execution_id]["status"] == "running"
        assert _test_run_statuses(execution_id) == ["passed", "pending"]
        assert workbench_service.get_active_session_for_user() is None
        sessions = set(wb_common._workbench_sessions)

        response = await _workbench_start(http, start, environment_id)

        assert response.status_code == 409, response.text
        assert response.json()["error"]["message"] == ANOTHER_RUN
        assert set(wb_common._workbench_sessions) == sessions
        gap.release.set()
        assert await _ended(execution_id) == "passed"
        assert _test_run_statuses(execution_id) == ["passed", "passed"]


class TestRefusedBetweenTwoTests:
    """The first Test ended, the next has not started: the run is still in progress."""

    @pytest.mark.parametrize("start", STARTS)
    async def test_every_workbench_start_is_refused_and_the_next_test_runs(
        self, http: httpx.AsyncClient, environment_id: str, start: str
    ) -> None:
        await _refused_in_the_gap(http, "suite", start, environment_id)

    async def test_a_run_is_refused_in_a_regression_too(
        self, http: httpx.AsyncClient, environment_id: str
    ) -> None:
        await _refused_in_the_gap(http, "regression", "run", environment_id)


class TestTheReadBetweenTwoTests:
    """The read of a run in progress sees the gap the Workbench's session does not."""

    @pytest.mark.parametrize("entity_type", ["suite", "regression"])
    async def test_the_read_says_a_run_is_in_progress(
        self, http: httpx.AsyncClient, environment_id: str, entity_type: str
    ) -> None:
        entity_id = _two_tests_in(entity_type)
        async with _held_gap() as gap:
            execution_id = await _start_tracked(http, entity_type, entity_id, environment_id)
            await asyncio.wait_for(gap.reached.wait(), timeout=WAIT_SECONDS)
            assert _test_run_statuses(execution_id) == ["passed", "pending"]
            assert workbench_service.get_active_session_for_user() is None

            between = await http.get("/executions/in-progress")

            assert between.status_code == 200, between.text
            assert between.json()["data"] == {"in_progress": True}
            gap.release.set()
            assert await _ended(execution_id) == "passed"
            after = await http.get("/executions/in-progress")
            assert after.json()["data"] == {"in_progress": False}


class TestStartedWithNoRunInProgress:
    """The same starts are accepted once no run of the person is in progress."""

    @pytest.mark.parametrize("start", STARTS)
    async def test_a_start_after_the_suite_ended_is_accepted(
        self, http: httpx.AsyncClient, environment_id: str, start: str
    ) -> None:
        execution_id = await _start_tracked(http, "suite", _two_tests_in("suite"), environment_id)
        assert await _ended(execution_id) == "passed"

        response = await _workbench_start(http, start, environment_id)

        assert response.status_code == 200, response.text
        session_id = response.json()["data"]["session_id"]
        await asyncio.wait_for(wb_common._active_tasks[session_id], timeout=WAIT_SECONDS)
        assert wb_common._workbench_sessions[session_id]["status"] == "passed"


class TestATrackedRunStartsItsOwnTests:
    """A run in progress never refuses the Tests it starts itself."""

    @pytest.mark.parametrize("entity_type", ["suite", "regression"])
    async def test_every_test_of_the_run_starts(
        self, http: httpx.AsyncClient, environment_id: str, entity_type: str
    ) -> None:
        entity_id = _two_tests_in(entity_type)

        execution_id = await _start_tracked(http, entity_type, entity_id, environment_id)

        assert await _ended(execution_id) == "passed"
        assert _test_run_statuses(execution_id) == ["passed", "passed"]

    async def test_a_run_of_one_test_starts_it(
        self, http: httpx.AsyncClient, environment_id: str
    ) -> None:
        test = test_service.create_test({"name": "Run Alone", "workflow": _flow(_log_node("log"))})

        execution_id = await _start_tracked(http, "test", test["id"], environment_id)

        assert await _ended(execution_id) == "passed"
