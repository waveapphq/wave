"""What the Console says when a session reset or a restart ends a run (REQ-3.2.1.1)."""

import asyncio
import contextlib
import time
import uuid
from collections.abc import Awaitable, Callable, Iterator
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest

from tests.api.open_canvas_support import WAIT_SECONDS, Canvas, data_of, say, waits
from tests.api.save_body_support import started_app
from tests.api.services.workbench.parallel_harness import (  # noqa: F401
    delay_node,
    edge,
    engine_registries,
    log_node,
    make_session,
)
from tests.conftest import TEST_ENVIRONMENT_ID
from wavecore.api.services import log_streaming_service
from wavecore.api.services.workbench import _common as wb_common
from wavecore.api.services.workbench import service as workbench_service
from wavecore.api.services.workbench.open_canvas import ResetChoices

RESET_BLOCK = "Stopped because the session was reset"
RESTART = "WAVE run was interrupted (backend restart). Workflow is stopped"
RESTART_LINE = ("ERROR", RESTART, "SYSTEM", None)
SHUTDOWN_BLOCK = "Stopped by backend shutdown"
SHUTDOWN_TEST = "Test 'Parallel Test' canceled by backend shutdown"

Line = tuple[str, str, str, str | None]


class Heard:
    """What every Console and tab that follows the run is sent."""

    def __init__(self) -> None:
        self.lines: list[tuple[str, Line]] = []
        self.events: list[tuple[str, dict[str, Any]]] = []

    def publish(self, topic: str, entry: dict[str, Any]) -> None:
        line = (entry["level"], entry["message"], entry["source"], entry.get("blockId"))
        self.lines.append((topic, line))

    async def broadcast(self, topic: str, envelope: dict[str, Any]) -> None:
        self.events.append((topic, envelope["payload"]))

    def warnings(self, session_id: str) -> list[Line]:
        """The run's lines at WARN and above, in order, without the debugger's own."""
        return [
            line
            for topic, line in self.lines
            if topic == session_id and line[0] not in ("DEBUG", "INFO") and line[2] != "DEBUG"
        ]

    def ends(self, session_id: str) -> list[dict[str, Any]]:
        topic = f"workbench:{session_id}"
        return [
            event
            for heard, event in self.events
            if heard == topic and event["type"] == "execution_completed"
        ]


@pytest.fixture
def heard(monkeypatch: pytest.MonkeyPatch) -> Iterator[Heard]:
    from wavecore.api.app import app

    recorder = Heard()
    monkeypatch.setattr(log_streaming_service, "_publish", recorder.publish)
    manager = MagicMock()
    manager.broadcast_to_topic = AsyncMock(side_effect=recorder.broadcast)
    original = getattr(app.state, "ws_manager", None)
    app.state.ws_manager = manager
    yield recorder
    app.state.ws_manager = original


async def _until(reached: Callable[[], bool]) -> None:
    for _ in range(500):
        if reached():
            return
        await asyncio.sleep(0.01)
    raise AssertionError("the run never got there")


def _wait_for(reached: Callable[[], bool]) -> None:
    """The same wait for a run on a started app, which goes on another thread."""
    deadline = time.monotonic() + WAIT_SECONDS
    while not reached():
        assert time.monotonic() < deadline, "the run never got there"
        time.sleep(0.01)


async def _whole_test(**start: Any) -> dict[str, Any]:
    """A run of the user's open Test that stands on its Delay Block."""
    session_id = str(uuid.uuid4())
    session = make_session(session_id, breakpoints=start.pop("breakpoints", None))
    session.update(start.pop("lineage", {}))
    wb_common._workbench_sessions[session_id] = session
    wb_common._user_active_session[wb_common.DEFAULT_USER_ID] = session_id
    nodes = [log_node("first", "First"), delay_node("wait", 5000, "Wait")]
    edges = [edge("start-node", "first"), edge("first", "wait")]
    wb_common._active_tasks[session_id] = asyncio.create_task(
        workbench_service._execute_workflow(session_id, nodes, edges, {}, **start)
    )
    if session["breakpoints"]:
        await _until(lambda: session["paused_node_id"] == "wait")
    else:
        await _until(lambda: session["block_states"].get("wait") == "running")
    return session


async def _paused_test() -> dict[str, Any]:
    return await _whole_test(breakpoints={"wait"})


async def _part_of_a_test() -> dict[str, Any]:
    return await _whole_test(start_node_id="wait")


async def _function_on_its_own() -> dict[str, Any]:
    """A Function opened on its own whose run stands on its inner Delay Block."""
    started = workbench_service.start_standalone_function_run(
        function_def={
            "name": "login_flow",
            "inputs": [],
            "outputs": [],
            "variables": [],
            "workflow": {
                "nodes": [delay_node("wait", 5000, "Wait")],
                "edges": [edge("start-node", "wait")],
            },
        },
        function_name="login_flow",
        function_id=str(uuid.uuid4()),
        environment_id=TEST_ENVIRONMENT_ID,
    )
    session = wb_common._workbench_sessions[started["session_id"]]
    await _until(lambda: session["block_states"].get("wait") == "running")
    return session


async def _unwound(task: "asyncio.Task[None]") -> None:
    with contextlib.suppress(asyncio.CancelledError):
        await asyncio.wait_for(task, timeout=5.0)


async def _reset(session: dict[str, Any], choices: ResetChoices | None = None) -> None:
    task = wb_common._active_tasks[session["session_id"]]
    assert workbench_service.clear_session_for_user(reset=choices) == {"cleared": True}
    await _unwound(task)


@pytest.mark.usefixtures("engine_registries")
class TestASessionResetUnderItsRun:
    """Two lines of its own at WARN, never the shutdown text."""

    @pytest.mark.parametrize("start", [_whole_test, _paused_test], ids=["running", "paused"])
    @pytest.mark.parametrize(
        "choices", [None, ResetChoices(console_logs=False)], ids=["close", "reset"]
    )
    async def test_a_test_says_that_the_session_was_reset(
        self,
        heard: Heard,
        start: Callable[[], Awaitable[dict[str, Any]]],
        choices: ResetChoices | None,
    ) -> None:
        session = await start()
        session_id = session["session_id"]
        assert heard.warnings(session_id) == []

        await _reset(session, choices)

        assert heard.warnings(session_id) == [
            ("WARN", RESET_BLOCK, "Delay : Wait", "wait"),
            (
                "WARN",
                "Test 'Parallel Test' stopped because the session was reset",
                "SYSTEM",
                None,
            ),
        ]
        assert session["status"] == "stopped"
        assert session["block_states"] == {"first": "passed", "wait": "stopped"}
        assert heard.ends(session_id) == [{"type": "execution_completed", "status": "stopped"}]

    async def test_a_part_of_a_test_gets_the_blocks_line_only(self, heard: Heard) -> None:
        session = await _part_of_a_test()

        await _reset(session)

        assert heard.warnings(session["session_id"]) == [
            ("WARN", RESET_BLOCK, "Delay : Wait", "wait")
        ]
        assert session["status"] == "stopped"

    async def test_a_function_on_its_own_is_named_as_a_function(self, heard: Heard) -> None:
        session = await _function_on_its_own()
        session_id = session["session_id"]
        assert heard.warnings(session_id) == []

        await _reset(session)

        lines = heard.warnings(session_id)
        assert ("WARN", RESET_BLOCK, "Delay : Wait", "wait") in lines
        assert lines[-1] == (
            "WARN",
            "Function 'login_flow' stopped because the session was reset",
            "SYSTEM",
            None,
        )
        assert {line[1] for line in lines[:-1]} == {RESET_BLOCK}
        assert session["status"] == "stopped"
        assert session["block_states"]["wait"] == "stopped"
        assert heard.ends(session_id) == [{"type": "execution_completed", "status": "stopped"}]

    async def test_a_function_on_its_own_gets_the_blocks_line_and_its_own_alone(
        self, heard: Heard
    ) -> None:
        session = await _function_on_its_own()

        await _reset(session)

        assert heard.warnings(session["session_id"]) == [
            ("WARN", RESET_BLOCK, "Delay : Wait", "wait"),
            (
                "WARN",
                "Function 'login_flow' stopped because the session was reset",
                "SYSTEM",
                None,
            ),
        ]


@pytest.mark.usefixtures("engine_registries")
class TestStopOfAFunctionsOwnRun:
    """Stop ends the run for every tab that follows it, and names no Test."""

    async def test_the_tabs_hear_the_end_and_no_line_names_a_test(self, heard: Heard) -> None:
        session = await _function_on_its_own()
        session_id = session["session_id"]
        task = wb_common._active_tasks[session_id]

        workbench_service.stop_workbench_run(session_id)
        await _unwound(task)

        assert heard.ends(session_id) == [{"type": "execution_completed", "status": "stopped"}]
        lines = heard.warnings(session_id)
        assert ("WARN", "Stopped by user", "Delay : Wait", "wait") in lines
        assert [line for line in lines if line[1].startswith("Test ")] == []

    async def test_the_block_that_stands_for_the_function_says_nothing(self, heard: Heard) -> None:
        session = await _function_on_its_own()
        session_id = session["session_id"]
        task = wb_common._active_tasks[session_id]

        workbench_service.stop_workbench_run(session_id)
        await _unwound(task)

        named = {name for line in heard.warnings(session_id) for name in (line[2], line[3])}
        assert "wait" in named
        assert wb_common._STANDALONE_FUNCTION_NODE_ID not in named


@pytest.mark.usefixtures("engine_registries")
class TestARunCutOffByARestart:
    """One line at ERROR takes the place of the two shutdown lines."""

    @pytest.mark.parametrize(
        "start",
        [_whole_test, _paused_test, _part_of_a_test, _function_on_its_own],
        ids=["running", "paused", "part-of-a-test", "function"],
    )
    async def test_the_run_reads_stopped_with_one_line(
        self, heard: Heard, start: Callable[[], Awaitable[dict[str, Any]]]
    ) -> None:
        session = await start()
        session_id = session["session_id"]
        assert heard.warnings(session_id) == []

        await wb_common._clear_sessions()

        assert heard.warnings(session_id) == [RESTART_LINE]
        assert session["status"] == "stopped"
        assert session["block_states"]["wait"] == "stopped"
        assert heard.ends(session_id) == [
            {"type": "execution_completed", "status": "stopped", "interrupted": True}
        ]

    async def test_a_test_of_a_suite_run_keeps_its_two_lines(self, heard: Heard) -> None:
        lineage = {"parent_execution_id": str(uuid.uuid4()), "suite_id": str(uuid.uuid4())}
        session = await _whole_test(lineage=lineage)

        await wb_common._clear_sessions()

        assert heard.warnings(session["session_id"]) == [
            ("WARN", SHUTDOWN_BLOCK, "Delay : Wait", "wait"),
            ("FATAL", SHUTDOWN_TEST, "SYSTEM", None),
        ]
        assert session["status"] == "stopped"

    async def test_the_end_of_a_test_of_a_suite_run_says_interrupted(self, heard: Heard) -> None:
        lineage = {"parent_execution_id": str(uuid.uuid4()), "suite_id": str(uuid.uuid4())}
        session = await _whole_test(lineage=lineage)
        session_id = session["session_id"]
        assert heard.ends(session_id) == []

        await wb_common._clear_sessions()

        assert heard.ends(session_id) == [
            {"type": "execution_completed", "status": "stopped", "interrupted": True}
        ]


class TestTheStoredLogOfATrackedRun:
    """A run started from a list or by an assistant keeps the same lines in Executions."""

    @staticmethod
    def _start(canvas: Canvas) -> tuple[str, str]:
        """A list run that stands on its Delay Block: the execution and the Test's name."""
        test_id = canvas.test(say("one", "first"), waits("wait", 20_000))
        body = {"type": "test", "id": test_id, "environment_id": canvas.environment_id}
        started = canvas.client.post("/executions", json=body)
        assert started.status_code == 201, started.text
        execution = started.json()["data"]
        states = wb_common._workbench_sessions[execution["id"]]["block_states"]
        _wait_for(lambda: states.get("wait") == "running")
        return str(execution["id"]), str(execution["name"])

    @staticmethod
    def _stored(canvas: Canvas, execution_id: str) -> list[tuple[Any, Any]]:
        page = data_of(canvas.client.get(f"/executions/{execution_id}/logs"))
        lines = [(entry.get("level"), entry.get("message")) for entry in page["entries"]]
        return [line for line in lines if line[0] not in ("DEBUG", "INFO")]

    def test_a_reset_leaves_its_two_lines(self) -> None:
        with started_app() as client:
            canvas = Canvas(client)
            execution_id, name = self._start(canvas)
            task = wb_common._active_tasks[execution_id]
            canvas.clear()
            _wait_for(task.done)

            assert canvas.reaches_execution(execution_id, ["stopped"]) == "stopped"
            assert self._stored(canvas, execution_id) == [
                ("WARN", RESET_BLOCK),
                ("WARN", f"Test '{name}' stopped because the session was reset"),
            ]

    def test_a_restart_leaves_its_one_line(self) -> None:
        with started_app() as client:
            execution_id, _name = self._start(Canvas(client))

        with started_app() as client:
            canvas = Canvas(client)
            assert self._stored(canvas, execution_id) == [("ERROR", RESTART)]
            assert canvas.reaches_execution(execution_id, ["stopped"]) == "stopped"
