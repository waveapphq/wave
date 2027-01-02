"""Assert failure lines in the run log, in the order a reader sees them (REQ-3.5.1.13)."""

import uuid
from typing import Any

import pytest

from tests.api.services.workbench.parallel_harness import (  # noqa: F401
    assert_node,
    edge,
    engine_registries,
    log_node,
    run_graph,
)
from wavecore.api.services import log_streaming_service

pytestmark = pytest.mark.usefixtures("engine_registries")


def _check_lines(session_id: str) -> list[tuple[str, str, str]]:
    """The Assert block's run log lines as (level, source, message), the start line left out."""
    return [
        (str(entry["level"]), str(entry["source"]), str(entry["message"]))
        for entry in log_streaming_service.get_logs(session_id)
        if entry.get("blockId") == "chk" and not str(entry["message"]).startswith("Executing '")
    ]


async def _run(expression: str, variables: dict[str, Any]) -> tuple[dict[str, Any], str]:
    session_id = f"assert-lines-{uuid.uuid4().hex[:10]}"
    nodes = [
        assert_node("chk", expression, name="Check", fail_current_scope=False),
        log_node("next", "Next", "'NEXT'"),
    ]
    edges = [edge("start-node", "chk"), edge("chk", "next")]
    session = await run_graph(session_id, nodes, edges, variables)
    return session, session_id


class TestAnExpressionThatStopsWithAnError:
    async def test_the_expression_and_its_values_come_before_the_block_failure(self) -> None:
        session, session_id = await _run("x > 3", {"x": None})

        assert session["status"] == "failed"
        assert session["block_states"]["chk"] == "failed"
        assert _check_lines(session_id) == [
            ("ERROR", "Assert : Check", "  - Expression: x > 3"),
            ("ERROR", "Assert : Check", "    x: null"),
            (
                "ERROR",
                "SYSTEM",
                "Block 'Check' failed: A value is empty (null), so '>' cannot compare it: x > 3",
            ),
        ]


class TestAFalseExpression:
    async def test_the_summary_expression_and_values_log_at_warn(self) -> None:
        session, session_id = await _run("a > 5 and b == 'up'", {"a": 3, "b": "down"})

        assert session["status"] == "passed"
        warns = [line for line in _check_lines(session_id) if line[0] == "WARN"]
        assert warns == [
            ("WARN", "Assert : Check", "Assertion failed: 1 of 1 assertions failed"),
            ("WARN", "Assert : Check", "  - Expression: a > 5 and b == 'up'"),
            ("WARN", "Assert : Check", "    a: 3"),
            ("WARN", "Assert : Check", "    b: 'down'"),
        ]
