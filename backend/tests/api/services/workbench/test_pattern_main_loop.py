"""A slow pattern holds up only its own run (REQ-3.3.1.2, REQ-3.4.1.10, REQ-3.1.3.13).

While a run matches, another task on the main loop keeps running, for every place of a run that
matches a pattern a user wrote. Results, console lines and variable updates stay as they are,
lanes that share a computed variable never disturb each other, and a stopped run writes nothing.
"""

import asyncio
import os
import uuid
from collections.abc import Generator
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest

from tests.api.services.workbench.parallel_harness import (
    branch,
    delay_node,
    edge,
    engine_registries,
    log_messages,
    log_node,
    make_session,
    parallel_node,
    setter_node,
)
from tests.api.services.workbench.pattern_harness import (
    BLOCK,
    GRAPHS,
    SLOW_HIT_PATTERN,
    StartedRun,
    pattern_blocks,
    ran,
)
from tests.api.services.workbench.slot_harness import Graph
from tests.api.services.workbench.stored_run_harness import run_over_http, stored_test, tab
from tests.api.services.workbench.test_remote_exec_function_levels import rex_node
from tests.pattern_process_support import (
    ENDLESS_TEXT,
    SLOW_PATTERN,
    SLOW_TEXT,
    LoopWatch,
    PatternProcesses,
    matching_rows,
    pattern_processes,
    rows,
    until,
    until_matching,
)
from wavecore.api.app import app
from wavecore.api.services.workbench import _common as wb_common
from wavecore.api.services.workbench import remote_exec
from wavecore.api.services.workbench import service as workbench_service
from wavecore.api.services.workbench.execution import _execute_workflow
from wavecore.core.ssh.session_registry import SSHSessionRegistry

__all__ = ["engine_registries", "pattern_blocks", "pattern_processes", "tab"]

pytestmark = pytest.mark.usefixtures("pattern_blocks")

HOST_SESSION = "pattern-host-session"


@pytest.fixture(autouse=True)
def _no_coverage_in_children(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in [key for key in os.environ if key.startswith("COV_CORE_")]:
        monkeypatch.delenv(name)


def table_value(text: str) -> dict[str, Any]:
    """The stored form of a table with one text row."""
    return {"columns": [{"name": "text", "type": "string"}], "rows": [[text]]}


@pytest.fixture
def pushed(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, Any]]:
    """The variable updates the tabs get, as (name, value)."""
    # The app as it is now: a reload in another test file leaves this module an old one.
    from wavecore.api.app import app as current_app

    updates: list[tuple[str, Any]] = []

    async def push(event: dict[str, Any]) -> None:
        updates.append((event["path"], event["value"]))

    service = AsyncMock()
    service.push_variable_change.side_effect = push
    monkeypatch.setattr(current_app.state, "variable_push_service", service, raising=False)
    return updates


def _lazy(session_id: str, expressions: dict[str, tuple[str, str]], **literals: Any) -> Any:
    return workbench_service._build_lazy_variables(session_id, literals, expressions, {})


def _started_with(graph: Graph, expressions: dict[str, tuple[str, str]]) -> StartedRun:
    """The graph under way over computed variables, as a run holds them."""
    session_id = f"pattern-{uuid.uuid4().hex}"
    run = StartedRun.__new__(StartedRun)
    run.session_id = session_id
    run.variables = _lazy(session_id, expressions, **graph.variables)
    run.session = make_session(session_id)
    run.session["variables"] = run.variables
    wb_common._workbench_sessions[session_id] = run.session
    run.task = asyncio.create_task(
        _execute_workflow(session_id, graph.nodes, graph.edges, run.variables)
    )
    wb_common._active_tasks[session_id] = run.task
    return run


class TestOtherWorkGoesOn:
    """Every Block and setting that matches a pattern leaves the main loop free."""

    @pytest.mark.parametrize("kind", [kind for kind in GRAPHS if kind != "wait-until"])
    async def test_while_a_block_matches_slowly(self, kind: str, tmp_path: Path) -> None:
        async with LoopWatch() as watch:
            run = await ran(GRAPHS[kind](SLOW_TEXT, SLOW_PATTERN, tmp_path))

        assert watch.kept_running(), (watch.longest_wait, watch.elapsed)
        assert run.states[BLOCK] in ("passed", "warning"), run.states

    async def test_while_a_wait_until_checks_slowly(self, tmp_path: Path) -> None:
        async with LoopWatch() as watch:
            run = await ran(GRAPHS["wait-until"](SLOW_TEXT, SLOW_HIT_PATTERN, tmp_path))

        assert watch.kept_running(), (watch.longest_wait, watch.elapsed)
        assert run.variables["answer"] is True

    @pytest.mark.parametrize("operation", ["csv", "excel"])
    async def test_while_a_table_is_filtered_before_it_is_written(
        self, operation: str, tmp_path: Path
    ) -> None:
        graph = GRAPHS[operation](SLOW_TEXT, SLOW_PATTERN, tmp_path)
        config = graph.nodes[0]["data"]["config"]
        written = {"operation": "serialize"}
        if operation == "excel":
            written = {"operation": "write", "workbook": str(tmp_path / "written.xlsx")}
        config["values"] = {"table": "rows", "filters": config["values"]["filters"], **written}
        config["outputBindings"] = {}
        graph.nodes[0]["data"]["expressionFields"] = ["table"]
        graph.variables = {"rows": rows(SLOW_TEXT)}

        async with LoopWatch() as watch:
            run = await ran(graph)

        assert watch.kept_running(), (watch.longest_wait, watch.elapsed)
        assert run.states[BLOCK] == "passed", log_messages(run.session_id)


@pytest.fixture
def remote_body() -> Generator[list[dict[str, Any]], None, None]:
    """A remote host stand-in: the settings each body Block was sent with."""
    sent: list[dict[str, Any]] = []

    async def answer(
        _worker: Any, _plugin: str, params: dict[str, Any], *_rest: Any
    ) -> dict[str, Any]:
        sent.append(params)
        return {"return_value": {"exists": True}, "logs": [], "status": "passed"}

    with (
        patch.object(remote_exec, "open_worker", AsyncMock(return_value=MagicMock())),
        patch.object(remote_exec, "run_on_worker", AsyncMock(side_effect=answer)),
        patch.object(remote_exec, "close_worker", AsyncMock()),
    ):
        yield sent


async def _run_remotely(session_ref: str, path: str) -> StartedRun:
    """A File I/O Stats inside Remote Execution, both settings given as expressions."""
    container = rex_node("rex", session_ref, expression=True)
    node = log_node("in-body", "In body")
    node["data"].update(elementType="file-io", expressionFields=["path"])
    node["data"]["config"]["values"] = {"operation": "stats", "path": path}
    graph = Graph(
        [container, node],
        [edge("start-node", "rex"), edge("rex", "in-body", "body")],
        {"rows": rows(SLOW_TEXT), "rex_rsid": None},
    )
    registry = SSHSessionRegistry()
    registry.register(HOST_SESSION, MagicMock(), None, "host-1", None, None, connect_timeout=30)
    session_id = f"pattern-{uuid.uuid4().hex}"
    session = make_session(session_id)
    session["ssh_session_registry"] = registry
    wb_common._workbench_sessions[session_id] = session
    run = StartedRun.__new__(StartedRun)
    run.session_id, run.session, run.variables = session_id, session, graph.variables
    run.task = asyncio.create_task(
        _execute_workflow(session_id, graph.nodes, graph.edges, graph.variables)
    )
    return await run.finished()


class TestAFunctionRunAlone:
    """The inputs of a Function run alone are matched off the main loop (REQ-3.1.2.10)."""

    async def test_while_an_input_matches_slowly(
        self, tab: httpx.AsyncClient, tmp_path: Path  # noqa: F811
    ) -> None:
        graph = GRAPHS["function-input"](SLOW_TEXT, SLOW_PATTERN, tmp_path)
        test_id = stored_test(
            [log_node("other", "Other"), *graph.nodes],
            [edge("start-node", "other"), edge("other", BLOCK)],
            {"rows": {"type": "table", "value": table_value(SLOW_TEXT)}},
        )
        earlier = await run_over_http(tab, test_id, single_node_id="other")
        assert earlier["status"] == "passed"

        async with LoopWatch() as watch:
            session = await run_over_http(
                tab, test_id, scope_mode="function", scoped_function_node_id=BLOCK
            )

        assert watch.kept_running(), (watch.longest_wait, watch.elapsed)
        assert session["status"] == "passed", log_messages(session["session_id"])
        assert "0" in log_messages(session["session_id"])


class TestRemoteExecutionSettings:
    """Settings that WAVE resolves for a remote host are matched off the main loop too."""

    async def test_a_setting_of_a_block_in_the_body(
        self, remote_body: list[dict[str, Any]]
    ) -> None:
        async with LoopWatch() as watch:
            run = await _run_remotely(repr(HOST_SESSION), f"'/data/' + str({matching_rows()})")

        assert watch.kept_running(), (watch.longest_wait, watch.elapsed)
        assert [params["path"] for params in remote_body] == ["/data/0"]
        assert run.status == "passed", log_messages(run.session_id)

    async def test_the_session_id_of_the_container(self, remote_body: list[dict[str, Any]]) -> None:
        session_ref = f"{HOST_SESSION!r} if {matching_rows()} == 0 else ''"

        async with LoopWatch() as watch:
            run = await _run_remotely(session_ref, "'/data'")

        assert watch.kept_running(), (watch.longest_wait, watch.elapsed)
        assert [params["path"] for params in remote_body] == ["/data"]
        assert run.status == "passed", log_messages(run.session_id)


class TestAnExpressionOutsideARun:
    """POST /variables/evaluate answers while other requests go on (REQ-5.2.4.7)."""

    async def _evaluate(self, expression: str, text: str) -> httpx.Response:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://wave") as client:
            return await client.post(
                "/variables/evaluate",
                json={
                    "expression": expression,
                    "context": {
                        "variables": {"rows": {"type": "table", "value": table_value(text)}}
                    },
                },
            )

    async def test_the_main_loop_stays_free(self) -> None:
        async with LoopWatch() as watch:
            response = await self._evaluate(matching_rows(), SLOW_TEXT)

        assert response.status_code == 200, response.json()
        assert response.json()["data"]["result"] == 0
        assert watch.kept_running(), (watch.longest_wait, watch.elapsed)

    async def test_its_process_ends_with_the_evaluation(
        self, pattern_processes: PatternProcesses  # noqa: F811
    ) -> None:
        first = await self._evaluate(matching_rows(), "aaa")
        second = await self._evaluate(matching_rows(), "aaa")

        assert (first.json()["data"]["result"], second.json()["data"]["result"]) == (1, 1)
        assert len(pattern_processes.groups) == 2
        assert pattern_processes.running() == []
        assert pattern_processes.unreaped() == []

    async def test_an_expression_with_no_pattern_starts_no_process(
        self, pattern_processes: PatternProcesses  # noqa: F811
    ) -> None:
        response = await self._evaluate("rows.row_count()", "aaa")

        assert response.json()["data"]["result"] == 1
        assert pattern_processes.groups == []


class TestWhatAWaitCallsBack:
    """Console lines and variable updates of a slow match still arrive."""

    async def test_a_computed_variable_reaches_the_tabs(
        self, pushed: list[tuple[str, Any]]
    ) -> None:
        graph = Graph(
            [log_node(BLOCK, "Matcher", "'found ' + str(found)")], [edge("start-node", BLOCK)]
        )
        graph.variables = {"rows": rows(SLOW_TEXT)}

        async with LoopWatch() as watch:
            run = _started_with(graph, {"found": (matching_rows(), "integer")})
            await run.finished()
            await asyncio.sleep(0.05)

        assert watch.kept_running(), (watch.longest_wait, watch.elapsed)
        # Once as it is evaluated, once with what the Block changed.
        assert pushed == [("found", 0), ("found", 0)]
        assert run.variables["found"] == 0
        assert "found 0" in log_messages(run.session_id)

    async def test_console_lines_keep_their_order(self, tmp_path: Path) -> None:
        graph = GRAPHS["file-io"](SLOW_TEXT, SLOW_PATTERN, tmp_path)
        graph.nodes.append(log_node("after", "After", "'after the match'"))
        graph.edges.append(edge(BLOCK, "after"))

        async with LoopWatch() as watch:
            run = await ran(graph)

        messages = log_messages(run.session_id)
        assert watch.kept_running(), (watch.longest_wait, watch.elapsed)
        listed = next(i for i, line in enumerate(messages) if line.startswith("Listed "))
        assert (
            messages.index("Executing 'Matcher' (plugin/file-io)")
            < listed
            < messages.index("after the match")
        )


class TestLanesThatShareVariables:
    """Expressions of one run are evaluated one at a time, and a write waits its turn."""

    @staticmethod
    def _lanes(first: list[dict[str, Any]], second: list[dict[str, Any]]) -> Graph:
        lanes = [first, second]
        edges = [edge("start-node", "split")]
        for index, lane in enumerate(lanes):
            edges.append(edge("split", lane[0]["id"], f"b{index}"))
            edges += [
                edge(before["id"], after["id"])
                for before, after in zip(lane, lane[1:], strict=False)
            ]
        nodes = [parallel_node("split", [branch("b0"), branch("b1")]), *first, *second]
        return Graph(nodes, edges)

    async def test_two_lanes_reading_one_computed_variable_both_pass(
        self, pushed: list[tuple[str, Any]]
    ) -> None:
        graph = self._lanes(
            [log_node("one", "One", "'one ' + str(found)")],
            [log_node("two", "Two", "'two ' + str(found)")],
        )
        graph.variables = {"rows": rows(SLOW_TEXT)}

        async with LoopWatch() as watch:
            run = _started_with(graph, {"found": (matching_rows(), "integer")})
            await run.finished()
            await asyncio.sleep(0.05)

        assert watch.kept_running(), (watch.longest_wait, watch.elapsed)
        assert run.status == "passed", log_messages(run.session_id)
        assert {"one 0", "two 0"} <= set(log_messages(run.session_id))
        assert ("found", 0) in pushed

    async def test_a_write_of_another_lane_waits_for_the_evaluation(self) -> None:
        graph = self._lanes(
            [log_node("reader", "Reader", "'read ' + seen")],
            [delay_node("pause", 200), setter_node("write", "Write", {"mark": "new"})],
        )
        graph.variables = {"rows": rows(SLOW_TEXT), "mark": "old"}
        seen = f"mark + str({matching_rows()}) + mark"

        async with LoopWatch() as watch:
            run = _started_with(graph, {"seen": (seen, "string")})
            await run.finished()

        assert watch.kept_running(), (watch.longest_wait, watch.elapsed)
        assert "read old0old" in log_messages(run.session_id)
        assert run.variables["mark"] == "new"

    async def test_two_lanes_filling_two_computed_variables_never_look_like_a_loop(self) -> None:
        graph = self._lanes(
            [log_node("one", "One", "'one ' + str(left)")],
            [log_node("two", "Two", "'two ' + str(right)")],
        )
        graph.variables = {"rows": rows(SLOW_TEXT)}
        base = (matching_rows(), "integer")

        async with LoopWatch() as watch:
            run = _started_with(
                graph,
                {"base": base, "left": ("base + 1", "integer"), "right": ("base + 2", "integer")},
            )
            await run.finished()

        assert watch.kept_running(), (watch.longest_wait, watch.elapsed)
        assert run.status == "passed", log_messages(run.session_id)
        assert {"one 1", "two 2"} <= set(log_messages(run.session_id))

    async def test_a_value_written_to_the_variable_under_evaluation_stays(
        self, pattern_processes: PatternProcesses, tmp_path: Path  # noqa: F811
    ) -> None:
        go = tmp_path / "go"
        writer = GRAPHS["shell-script"]("", "", tmp_path).nodes[0]
        writer["id"] = "writer"
        writer["data"]["config"]["values"] = {
            "script": f"while [ ! -e '{go}' ]; do sleep 0.01; done; printf written"
        }
        writer["data"]["config"]["outputBindings"] = {"stdout": "found"}
        graph = self._lanes(
            [delay_node("pause", 300), log_node("reader", "Reader", "'read ' + found")], [writer]
        )
        graph.variables = {"rows": rows(SLOW_TEXT)}

        run = _started_with(graph, {"found": (f"str({matching_rows()})", "string")})
        await until_matching(pattern_processes)
        go.touch()
        await until("the write", lambda: run.variables.copy().get("found") == "written")
        assert run.states["reader"] == "running"
        await run.finished()

        assert run.status == "passed", log_messages(run.session_id)
        assert "read 0" in log_messages(run.session_id)
        assert run.variables["found"] == "written"


class TestAfterAStop:
    """The stopped Block writes no variable, no console line and no failure (REQ-3.2.2.4)."""

    async def test_a_computed_variable_stays_unwritten(
        self,
        pattern_processes: PatternProcesses,  # noqa: F811
        pushed: list[tuple[str, Any]],
    ) -> None:
        graph = Graph([log_node(BLOCK, "Matcher", "str(found)")], [edge("start-node", BLOCK)])
        graph.variables = {"rows": rows("aaa")}
        quick = _started_with(graph, {"found": (matching_rows(), "integer")})
        await quick.finished()
        await asyncio.sleep(0.05)
        assert len(pattern_processes.groups) == 1
        assert ("found", 1) in pushed
        pushed.clear()

        graph.variables = {"rows": rows(ENDLESS_TEXT)}
        run = _started_with(graph, {"found": (matching_rows(), "integer")})
        await until_matching(pattern_processes)
        await run.stopped()
        after_the_stop = log_messages(run.session_id)
        await asyncio.sleep(0.5)

        assert run.status == "stopped"
        assert pushed == []
        assert "found" not in run.variables.copy()
        assert list(run.variables.pending_expression_names()) == ["found"]
        assert log_messages(run.session_id) == after_the_stop
        assert not [line for line in after_the_stop if "failed" in line], after_the_stop

    @pytest.mark.parametrize("kind", ["assert", "csv", "file-io", "shell-script"])
    async def test_a_stopped_block_writes_no_output_and_no_failure(
        self,
        kind: str,
        pattern_processes: PatternProcesses,  # noqa: F811
        tmp_path: Path,
    ) -> None:
        await ran(GRAPHS[kind]("aaa", SLOW_PATTERN, tmp_path))
        assert len(pattern_processes.groups) == 1

        run = StartedRun(GRAPHS[kind](ENDLESS_TEXT, SLOW_PATTERN, tmp_path))
        await until_matching(pattern_processes)
        await run.stopped()
        after_the_stop = log_messages(run.session_id)
        await asyncio.sleep(0.5)

        assert run.status == "stopped"
        assert run.states[BLOCK] == "stopped"
        # What a stopped script printed is still its output.
        if kind != "shell-script":
            assert run.variables["answer"] is None
        assert log_messages(run.session_id) == after_the_stop
        assert not [line for line in after_the_stop if "failed" in line], after_the_stop
