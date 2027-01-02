"""One runnable graph per kind of Block that matches a pattern a user wrote."""

import asyncio
import time
import uuid
from collections.abc import Callable
from contextlib import suppress
from pathlib import Path
from typing import Any

import pytest
from openpyxl import Workbook

from tests.api.services.workbench.parallel_harness import (  # noqa: F401
    assert_node,
    edge,
    engine_registries,
    function_node,
    local_definition,
    log_node,
    make_node,
    make_session,
    start_graph,
)
from tests.api.services.workbench.slot_harness import Graph, case, if_else_node, switch_node
from tests.pattern_process_support import (
    SLOW_PATTERN,
    matching_rows,
    regex_check,
    regex_filter,
    rows,
    shell_lines,
)
from wavecore.api.services.workbench import _common as wb_common
from wavecore.api.services.workbench import service as workbench_service

BLOCK = "matcher"
# Slow as SLOW_PATTERN is, then a match on the last character.
SLOW_HIT_PATTERN = f"{SLOW_PATTERN}|!"

GraphOf = Callable[[str, str, Path], Graph]


@pytest.fixture
def pattern_blocks(engine_registries: Any) -> None:  # noqa: F811
    """Register the plugins whose settings hold a pattern, beside the controls and Log."""
    from wavecore.core.plugin_registry import register_plugin
    from wavecore.plugins.csv_parser import CSVParserPlugin
    from wavecore.plugins.excel_parser import ExcelParserPlugin
    from wavecore.plugins.file_io import FileIOPlugin
    from wavecore.plugins.python import PythonPlugin
    from wavecore.plugins.shell_exec import ShellExecPlugin
    from wavecore.plugins.shell_script import ShellScriptPlugin

    for plugin in (
        CSVParserPlugin,
        ExcelParserPlugin,
        FileIOPlugin,
        PythonPlugin,
        ShellExecPlugin,
        ShellScriptPlugin,
    ):
        register_plugin(plugin())


def _one(node: dict[str, Any], **variables: Any) -> Graph:
    return Graph([node], [edge("start-node", node["id"])], variables)


def _plugin(element_type: str, values: dict[str, Any], **bindings: str) -> dict[str, Any]:
    return make_node(
        BLOCK,
        element_type=element_type,
        node_type="plugin",
        config_values=values,
        output_bindings=bindings,
        name="Matcher",
    )


def _assert(text: str, pattern: str, _folder: Path) -> Graph:
    node = assert_node(BLOCK, "True", name="Matcher", fail_current_scope=False)
    node["data"]["config"]["values"]["assertions"] = [regex_check("text", pattern)]
    node["data"]["config"]["outputBindings"] = {"passed": "answer"}
    return _one(node, text=text, answer=None)


def _if_else(text: str, pattern: str, _folder: Path) -> Graph:
    graph = _one(if_else_node(BLOCK, [regex_check("text", pattern)]), text=text)
    graph.nodes += [log_node("yes", "Yes"), log_node("no", "No")]
    graph.edges += [edge(BLOCK, "yes", "branch_0"), edge(BLOCK, "no", "branch_1")]
    return graph


def _switch(text: str, pattern: str, _folder: Path) -> Graph:
    graph = _one(switch_node(BLOCK, [case("c0", [regex_check("text", pattern)])]), text=text)
    graph.nodes += [log_node("yes", "Yes"), log_node("after", "After")]
    graph.edges += [edge(BLOCK, "yes", "c0"), edge(BLOCK, "after", "then")]
    return graph


def _while(text: str, pattern: str, _folder: Path) -> Graph:
    node = make_node(
        BLOCK,
        element_type="while",
        config_values={
            "mode": "while-do",
            "conditions": [regex_check("text", pattern)],
            "max_iterations": 1,
        },
        output_bindings={"index": "round"},
        name="Matcher",
    )
    return _one(node, text=text, round=None)


def wait_until(text: str, pattern: str, timeout_ms: int, **values: Any) -> Graph:
    """A Wait Until that only checks, giving up after ``timeout_ms``."""
    node = make_node(
        BLOCK,
        element_type="wait-until",
        config_values={
            "conditions": [regex_check("text", pattern)],
            "timeout": timeout_ms,
            "check_interval": 10,
            "mode": "watch",
            "fail_current_scope": False,
            **values,
        },
        output_bindings={"passed": "answer", "elapsed": "waited"},
        name="Matcher",
    )
    return _one(node, text=text, answer=None, waited=None)


def _wait_until(text: str, pattern: str, _folder: Path) -> Graph:
    return wait_until(text, pattern, 60_000)


def _csv(text: str, pattern: str, _folder: Path) -> Graph:
    values = {
        "operation": "parse",
        "csv_content": f"text\n{text}\n",
        "filters": [regex_filter(pattern)],
    }
    return _one(_plugin("csv-parser", values, row_count="answer"), answer=None)


def _excel(text: str, pattern: str, folder: Path) -> Graph:
    workbook = Workbook()
    sheet = workbook.active
    assert sheet is not None
    sheet.append(["text"])
    sheet.append([text])
    path = folder / f"{uuid.uuid4().hex}.xlsx"
    workbook.save(path)
    values = {"operation": "read", "workbook": str(path), "filters": [regex_filter(pattern)]}
    return _one(_plugin("excel-parser", values, row_count="answer"), answer=None)


def _file_io(text: str, pattern: str, folder: Path) -> Graph:
    listed = folder / uuid.uuid4().hex
    listed.mkdir()
    (listed / text).write_text("", encoding="utf-8")
    values = {"operation": "list", "path": str(listed), "pattern": pattern}
    return _one(_plugin("file-io", values, count="answer"), answer=None)


def _stop_on_pattern(pattern: str) -> dict[str, Any]:
    return {"stop_on_pattern": True, "pass_pattern": pattern}


def _shell_script(text: str, pattern: str, _folder: Path) -> Graph:
    values = {"script": shell_lines([text]), **_stop_on_pattern(pattern)}
    return _one(_plugin("shell-script", values, stdout="answer"), answer=None)


def _shell_exec(text: str, pattern: str, _folder: Path) -> Graph:
    values = {"command": f"echo '{text}'", **_stop_on_pattern(pattern)}
    return _one(_plugin("shell-exec", values, stdout="answer"), answer=None)


def _python(text: str, pattern: str, _folder: Path) -> Graph:
    values = {"script": f"print({text!r})\n", **_stop_on_pattern(pattern)}
    return _one(_plugin("python", values, stdout="answer"), answer=None)


def _plugin_setting(text: str, pattern: str, _folder: Path) -> Graph:
    node = log_node(BLOCK, "Matcher", f"str({matching_rows(pattern=pattern)})")
    return _one(node, rows=rows(text))


def _control_setting(text: str, pattern: str, _folder: Path) -> Graph:
    node = make_node(
        BLOCK,
        element_type="variable-setter",
        config_values={"variables": {"answer": matching_rows(pattern=pattern)}},
        name="Matcher",
    )
    node["data"]["expressionFields"] = ["variables.answer"]
    return _one(node, rows=rows(text), answer=None)


def _function_input(text: str, pattern: str, _folder: Path) -> Graph:
    definition = local_definition(
        "Counter", [log_node("shown", "Shown", "str(found)")], [edge("start-node", "shown")]
    )
    definition["inputs"] = [{"name": "found", "type": "integer", "required": True}]
    node = function_node(BLOCK, definition)
    node["data"]["config"]["values"] = {"found": matching_rows(pattern=pattern)}
    node["data"]["expressionFields"] = ["found"]
    return _one(node, rows=rows(text))


GRAPHS: dict[str, GraphOf] = {
    "assert": _assert,
    "if-else": _if_else,
    "switch": _switch,
    "while": _while,
    "wait-until": _wait_until,
    "csv": _csv,
    "excel": _excel,
    "file-io": _file_io,
    "shell-script": _shell_script,
    "shell-exec": _shell_exec,
    "python": _python,
    "plugin-setting": _plugin_setting,
    "control-setting": _control_setting,
    "function-input": _function_input,
}


class StartedRun:
    """A graph under way, started as a run starts it."""

    def __init__(self, graph: Graph) -> None:
        self.session_id = f"pattern-{uuid.uuid4().hex}"
        self.variables = graph.variables
        self.session, self.task = start_graph(
            self.session_id, graph.nodes, graph.edges, graph.variables
        )
        wb_common._active_tasks[self.session_id] = self.task

    async def finished(self, seconds: float = 40.0) -> "StartedRun":
        await asyncio.wait_for(asyncio.shield(self.task), seconds)
        return self

    async def stopped(self) -> float:
        """Press Stop and answer how long the run took to end."""
        started = time.monotonic()
        workbench_service.stop_workbench_run(self.session_id)
        with suppress(asyncio.CancelledError):
            await asyncio.wait_for(asyncio.shield(self.task), 20)
        return time.monotonic() - started

    @property
    def status(self) -> str:
        return str(self.session["status"])

    @property
    def states(self) -> dict[str, str]:
        return dict(self.session["block_states"])


async def ran(graph: Graph) -> StartedRun:
    """The graph run to its end."""
    return await StartedRun(graph).finished()
