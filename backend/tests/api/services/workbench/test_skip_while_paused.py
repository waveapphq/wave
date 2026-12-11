"""Skip Block and a Skip toggle while paused paint Skipped at once (REQ-3.2.2.2)."""

import asyncio
import contextlib
import uuid
from collections.abc import AsyncIterator
from typing import Any

import httpx
import pytest

from tests.api.services.workbench.parallel_harness import (  # noqa: F401
    edge,
    engine_registries,
    log_messages,
    log_node,
    start_graph,
    wait_until_paused,
)
from wavecore.api.services.workbench import _common as _wb_common
from wavecore.api.services.workbench import service as workbench_service

pytestmark = pytest.mark.usefixtures("engine_registries")


@pytest.fixture
def status_events(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    """Every block status event the canvas received, in order."""
    from wavecore.api.app import app

    events: list[dict[str, Any]] = []

    class _Recorder:
        async def broadcast_to_topic(self, _topic: str, envelope: dict[str, Any]) -> None:
            payload = envelope["payload"]
            if payload.get("type") == "block_status_changed":
                events.append(payload)

    monkeypatch.setattr(app.state, "ws_manager", _Recorder(), raising=False)
    return events


@pytest.fixture(autouse=True)
async def _no_run_left_behind() -> AsyncIterator[None]:
    """A run a failed check left paused is canceled at teardown."""
    yield
    for task in _RUNS:
        task.cancel()
    await asyncio.gather(*_RUNS, return_exceptions=True)
    _RUNS.clear()


_RUNS: list["asyncio.Task[None]"] = []


@pytest.fixture
async def http() -> AsyncIterator[httpx.AsyncClient]:
    from wavecore.api.app import app

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        yield client


def _chain() -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    nodes = [
        log_node("a", "First", "'FIRST'"),
        log_node("b", "Second", "'SECOND'"),
        log_node("c", "Third", "'THIRD'"),
        log_node("d", "Fourth", "'FOURTH'"),
    ]
    edges = [edge("start-node", "a"), edge("a", "b"), edge("b", "c"), edge("c", "d")]
    return nodes, edges


def _skipped_events(events: list[dict[str, Any]], block_id: str) -> list[dict[str, Any]]:
    return [e for e in events if e["block_id"] == block_id and e["status"] == "skipped"]


async def _paused_at_second() -> tuple[str, dict[str, Any], "asyncio.Task[None]"]:
    session_id = str(uuid.uuid4())
    nodes, edges = _chain()
    session, task = start_graph(session_id, nodes, edges, {}, breakpoints={"b"})
    _RUNS.append(task)
    await wait_until_paused(session, "b")
    assert (session["status"], session["paused_node_id"]) == ("paused", "b")
    return session_id, session, task


class TestSkipToggleWhilePaused:
    """A Skip toggle on a later Block while paused is accepted and painted at once."""

    async def test_the_toggle_is_accepted_and_paints_the_block_skipped(
        self, http: httpx.AsyncClient, status_events: list[dict[str, Any]]
    ) -> None:
        session_id, session, task = await _paused_at_second()

        response = await http.post(
            f"/workbench/{session_id}/skip", json={"skipped_node_ids": ["d"]}
        )

        assert response.status_code == 200, response.text
        assert session["skipped_node_ids"] == ["d"]
        assert session["block_states"].get("d") == "skipped"
        assert len(_skipped_events(status_events, "d")) == 1
        assert session["status"] == "paused"

        workbench_service.continue_session(session_id=session_id)
        await asyncio.wait_for(task, timeout=10.0)
        assert session["block_states"].get("d") == "skipped"
        assert "FOURTH" not in log_messages(session_id)
        assert len(_skipped_events(status_events, "d")) == 1

    async def test_the_skipped_block_matches_a_reload(
        self, http: httpx.AsyncClient, status_events: list[dict[str, Any]]
    ) -> None:
        session_id, session, task = await _paused_at_second()

        await http.post(f"/workbench/{session_id}/skip", json={"skipped_node_ids": ["c", "d"]})

        painted = {e["block_id"] for e in status_events if e["status"] == "skipped"}
        stored = {block for block, state in session["block_states"].items() if state == "skipped"}
        assert painted == stored == {"c", "d"}
        _wb_common._active_tasks[session_id] = task
        try:
            workbench_service.stop_workbench_run(session_id=session_id)
            with contextlib.suppress(asyncio.CancelledError):
                await asyncio.wait_for(task, timeout=10.0)
        finally:
            _wb_common._active_tasks.pop(session_id, None)

    async def test_an_unskip_while_paused_clears_the_painted_skip_and_the_block_runs(
        self, http: httpx.AsyncClient, status_events: list[dict[str, Any]]
    ) -> None:
        session_id, session, task = await _paused_at_second()
        await http.post(f"/workbench/{session_id}/skip", json={"skipped_node_ids": ["d"]})
        assert session["block_states"].get("d") == "skipped"

        response = await http.post(f"/workbench/{session_id}/skip", json={"skipped_node_ids": []})

        assert response.status_code == 200, response.text
        assert "d" not in session["block_states"]
        workbench_service.continue_session(session_id=session_id)
        await asyncio.wait_for(task, timeout=10.0)
        assert session["block_states"].get("d") == "passed"
        assert "FOURTH" in log_messages(session_id)
        assert len(_skipped_events(status_events, "d")) == 1

    async def test_a_toggle_on_a_block_with_a_state_this_run_does_not_paint_it(
        self, http: httpx.AsyncClient, status_events: list[dict[str, Any]]
    ) -> None:
        session_id, session, task = await _paused_at_second()
        assert session["block_states"].get("a") == "passed"

        response = await http.post(
            f"/workbench/{session_id}/skip", json={"skipped_node_ids": ["a"]}
        )

        assert response.status_code == 200, response.text
        assert _skipped_events(status_events, "a") == []
        assert session["block_states"].get("a") == "passed"
        workbench_service.continue_session(session_id=session_id)
        await asyncio.wait_for(task, timeout=10.0)
        assert session["block_states"].get("a") == "passed"
        assert _skipped_events(status_events, "a") == []

    async def test_a_toggle_on_a_finished_run_keeps_its_refusal(
        self, http: httpx.AsyncClient
    ) -> None:
        session_id = str(uuid.uuid4())
        nodes, edges = _chain()
        session, task = start_graph(session_id, nodes, edges, {})
        await asyncio.wait_for(task, timeout=10.0)
        assert session["status"] == "passed"

        response = await http.post(
            f"/workbench/{session_id}/skip", json={"skipped_node_ids": ["d"]}
        )

        assert response.status_code == 409
        assert response.json()["error"]["message"] == (
            "Cannot update skipped blocks: session is 'passed', not running"
        )


class TestSkipBlockAtAPause:
    """Skip Block at a pause stores and paints the paused Block skipped; the run moves on."""

    async def test_the_paused_block_paints_skipped_and_the_run_pauses_next(
        self, http: httpx.AsyncClient, status_events: list[dict[str, Any]]
    ) -> None:
        session_id, session, task = await _paused_at_second()

        response = await http.post(f"/workbench/{session_id}/skip-block")

        assert response.status_code == 200, response.text
        await wait_until_paused(session, "c")
        assert session["block_states"].get("b") == "skipped"
        assert len(_skipped_events(status_events, "b")) == 1
        assert "SECOND" not in log_messages(session_id)
        workbench_service.continue_session(session_id=session_id)
        await asyncio.wait_for(task, timeout=10.0)
        assert session["block_states"].get("b") == "skipped"
