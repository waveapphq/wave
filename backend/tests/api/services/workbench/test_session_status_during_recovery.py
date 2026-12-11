"""The session status stays running while a Try/Catch or a Function recovers (REQ-3.2.2.6)."""

import uuid
from typing import Any

import pytest

from tests.api.services.workbench.parallel_harness import (  # noqa: F401
    branch,
    delay_node,
    edge,
    engine_registries,
    function_node,
    halt_node,
    local_definition,
    log_node,
    make_node,
    parallel_node,
    run_graph,
    try_catch_node,
)
from tests.api.services.workbench.slot_harness import (
    LOOP_OUTPUTS,
    TRUE,
    Edges,
    Nodes,
    case,
    for_node,
    retry_wait_node,
    switch_node,
)
from wavecore.api.services.workbench import _common as _wb_common

pytestmark = pytest.mark.usefixtures("engine_registries")


@pytest.fixture
def status_at_paint(monkeypatch: pytest.MonkeyPatch) -> dict[str, list[str]]:
    """The session status at the moment each block status event goes out, per block id."""
    from wavecore.api.app import app

    seen: dict[str, list[str]] = {}

    class _Recorder:
        async def broadcast_to_topic(self, topic: str, envelope: dict[str, Any]) -> None:
            payload = envelope["payload"]
            if payload.get("type") != "block_status_changed":
                return
            session_id = topic.removeprefix("workbench:")
            session = _wb_common._workbench_sessions.get(session_id) or {}
            seen.setdefault(payload["block_id"], []).append(str(session.get("status")))

    monkeypatch.setattr(app.state, "ws_manager", _Recorder(), raising=False)
    return seen


def _statuses_not_running(seen: dict[str, list[str]]) -> dict[str, list[str]]:
    """The blocks whose status paint went out while the session read anything but running."""
    return {block: statuses for block, statuses in seen.items() if set(statuses) != {"running"}}


def _boom(node_id: str = "boom") -> dict[str, Any]:
    return log_node(node_id, "Boom", "1/0")


def _parallel_failure() -> tuple[Nodes, Edges]:
    nodes = [
        parallel_node("inner", [branch("branch_1", "fails"), branch("branch_2", "passes")]),
        _boom(),
        log_node("sibling", "Sibling", "'SIBLING'"),
        log_node("tail", "Tail", "'TAIL'"),
    ]
    edges = [
        edge("inner", "boom", "branch_1"),
        edge("inner", "sibling", "branch_2"),
        edge("inner", "tail", "then"),
    ]
    return nodes, edges


def _switch_failure() -> tuple[Nodes, Edges]:
    nodes = [switch_node("inner", [case("case_hit", TRUE)]), _boom()]
    return nodes, [edge("inner", "boom", "case_hit")]


def _while_max_iterations() -> tuple[Nodes, Edges]:
    loop = make_node(
        "inner",
        label="While Loop",
        element_type="while",
        config_values={
            "mode": "while-do",
            "conditions": [{"type": "expression", "expression": "True"}],
            "max_iterations": 1,
        },
        output_bindings={"index": "idx"},
        name="inner",
    )
    return [loop, log_node("body", "Body", "'BODY'")], [edge("inner", "body", "body")]


def _wait_until_retry_failure() -> tuple[Nodes, Edges]:
    nodes = [retry_wait_node("inner", "rounds >= 1"), _boom()]
    return nodes, [edge("inner", "boom", "retry")]


def _loop_timeout() -> tuple[Nodes, Edges]:
    loop = for_node("inner", 3)
    loop["data"]["config"]["values"]["timeout"] = 0.05
    return [loop, delay_node("slow", 2000, "Slow")], [edge("inner", "slow", "body")]


def _catch_path_failure() -> tuple[Nodes, Edges]:
    nodes = [try_catch_node("inner"), _boom("trier"), _boom("catcher")]
    return nodes, [edge("inner", "trier", "try"), edge("inner", "catcher", "catch")]


def _finally_path_failure() -> tuple[Nodes, Edges]:
    nodes = [
        try_catch_node("inner", enable_catch=False, enable_finally=True),
        log_node("trier", "Trier", "'TRY'"),
        _boom("closer"),
    ]
    return nodes, [edge("inner", "trier", "try"), edge("inner", "closer", "finally")]


def _function_halt_failed() -> tuple[Nodes, Edges]:
    body = [halt_node("halt", scope="function", status="failed")]
    definition = local_definition("Halting", body, [edge("start-node", "halt")])
    return [function_node("inner", definition)], []


NESTED_FAILURES = {
    "parallel": _parallel_failure,
    "switch-case": _switch_failure,
    "while-max-iterations": _while_max_iterations,
    "wait-until-retry": _wait_until_retry_failure,
    "loop-timeout": _loop_timeout,
    "catch-path": _catch_path_failure,
    "finally-path": _finally_path_failure,
    "function-halt-failed": _function_halt_failed,
}


def _recovered_by_outer_catch(inner_nodes: Nodes, inner_edges: Edges) -> tuple[Nodes, Edges]:
    """The failing inner flow sits in the try path of ``outer``; its catch path recovers."""
    nodes = [
        try_catch_node("outer"),
        *inner_nodes,
        log_node("recover", "Recover", "'RECOVER'"),
        log_node("after", "After", "'AFTER'"),
    ]
    edges = [
        edge("start-node", "outer"),
        edge("outer", "inner", "try"),
        *inner_edges,
        edge("outer", "recover", "catch"),
        edge("outer", "after", "then"),
    ]
    return nodes, edges


class TestStatusWhileTryCatchRecovers:
    """A failure caught by a Try/Catch leaves the session running until the run ends."""

    @pytest.mark.parametrize("kind", list(NESTED_FAILURES))
    async def test_every_block_paints_while_the_session_reads_running(
        self, kind: str, status_at_paint: dict[str, list[str]]
    ) -> None:
        nodes, edges = _recovered_by_outer_catch(*NESTED_FAILURES[kind]())
        session_id = f"recovery-{uuid.uuid4().hex[:12]}"

        session = await run_graph(session_id, nodes, edges, dict(LOOP_OUTPUTS))

        assert session["block_states"].get("recover") == "passed", session["block_states"]
        assert session["block_states"].get("after") == "passed", session["block_states"]
        assert session["status"] == "passed"
        assert _statuses_not_running(status_at_paint) == {}


class TestStatusWhileFunctionRecovers:
    """A Function-scope Halt ends only the Function; the session stays running after it."""

    @pytest.mark.parametrize("halt_status", ["passed", "skipped"])
    async def test_every_block_paints_while_the_session_reads_running(
        self, halt_status: str, status_at_paint: dict[str, list[str]]
    ) -> None:
        body = [halt_node("halt", scope="function", status=halt_status)]
        definition = local_definition("Halting", body, [edge("start-node", "halt")])
        nodes = [function_node("fn", definition), log_node("after", "After", "'AFTER'")]
        edges = [edge("start-node", "fn"), edge("fn", "after")]
        session_id = f"recovery-{uuid.uuid4().hex[:12]}"

        session = await run_graph(session_id, nodes, edges, {})

        assert session["block_states"].get("after") == "passed", session["block_states"]
        assert session["status"] == "passed"
        assert _statuses_not_running(status_at_paint) == {}
