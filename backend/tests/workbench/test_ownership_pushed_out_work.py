"""Unsaved work of a tab a forced take-over pushed out keeps assistants out (REQ-5.2.7.16)."""

import json
from collections.abc import Iterator
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import WebSocket

from wavecore.api.exceptions import ConflictException
from wavecore.api.services.workbench import ownership
from wavecore.api.websocket import WebSocketManager

ALREADY_HELD_MESSAGE = r"^The workbench session is already held$"
MCP_HOLDER = {"id": "s1", "label": "claude-code (MCP)", "kind": "mcp"}


@pytest.fixture
def ws_manager() -> Iterator[WebSocketManager]:
    """A live manager the ownership slot reads to tell which tabs are still connected."""
    from wavecore.api.app import app
    from wavecore.api.websocket import session_registry

    manager = WebSocketManager()
    app.state.ws_manager = manager
    with patch.object(ownership, "_emit"):
        yield manager
    session_registry.clear_sessions()


async def _open_tab(manager: WebSocketManager, holder_id: str) -> str:
    """A browser tab's socket, identified with the tab's holder id."""
    socket = AsyncMock(spec=WebSocket)
    socket.__len__ = MagicMock(return_value=1)
    conn = await manager.connect(socket)
    identify = {"type": "identify", "holderId": holder_id, "pageId": f"page-of-{holder_id}"}
    await manager.handle_message(conn, json.dumps(identify))
    return conn


async def _report_draft(
    manager: WebSocketManager, conn: str, holder_id: str, *, dirty: bool
) -> None:
    frame = {"type": "draft_state", "holderId": holder_id, "dirty": dirty}
    await manager.handle_message(conn, json.dumps(frame))


async def _tab_with_unsaved_work(manager: WebSocketManager) -> str:
    """Tab h1 holds the session with unsaved work; its socket."""
    conn = await _open_tab(manager, "h1")
    ownership.claim("h1", "Holder One")
    await _report_draft(manager, conn, "h1", dirty=True)
    return conn


def _assistant_claims() -> None:
    ownership.claim("s1", "claude-code (MCP)", "mcp")


def _refused() -> None:
    with pytest.raises(ConflictException, match=ALREADY_HELD_MESSAGE):
        _assistant_claims()


class TestTheWorkIsKept:
    """No assistant gets the session while the pushed-out tab still has its unsaved work."""

    async def test_an_assistant_is_refused_while_the_taker_holds(
        self, ws_manager: WebSocketManager
    ) -> None:
        await _tab_with_unsaved_work(ws_manager)
        ownership.force_takeover("r1", "Caller With No Tab")

        _refused()

        assert ownership.get_holder()["id"] == "r1"

    async def test_an_assistant_is_refused_after_the_taker_let_go(
        self, ws_manager: WebSocketManager
    ) -> None:
        await _tab_with_unsaved_work(ws_manager)
        ownership.force_takeover("r1", "Caller With No Tab")
        ownership.release("r1")
        assert ownership.get_holder() is None

        _refused()

        assert ownership.get_holder() is None

    async def test_a_person_still_claims_the_free_session(
        self, ws_manager: WebSocketManager
    ) -> None:
        await _tab_with_unsaved_work(ws_manager)
        ownership.force_takeover("r1", "Caller With No Tab")
        ownership.release("r1")
        _refused()

        ownership.claim("h2", "Holder Two")

        assert ownership.get_holder() == {"id": "h2", "label": "Holder Two", "kind": "person"}


class TestTheWorkIsForgotten:
    """An assistant gets the session once that work is no longer at risk."""

    async def test_the_tab_holds_again_and_saves(self, ws_manager: WebSocketManager) -> None:
        conn = await _tab_with_unsaved_work(ws_manager)
        ownership.force_takeover("r1", "Caller With No Tab")
        ownership.release("r1")
        _refused()
        ownership.claim("h1", "Holder One")
        await _report_draft(ws_manager, conn, "h1", dirty=False)

        _assistant_claims()

        assert ownership.get_holder() == MCP_HOLDER

    async def test_the_tab_is_gone(self, ws_manager: WebSocketManager) -> None:
        conn = await _tab_with_unsaved_work(ws_manager)
        ownership.force_takeover("r1", "Caller With No Tab")
        _refused()
        ws_manager.disconnect(conn)

        _assistant_claims()

        assert ownership.get_holder() == MCP_HOLDER

    async def test_a_tab_that_took_over_reports_its_own_clean_draft(
        self, ws_manager: WebSocketManager
    ) -> None:
        await _tab_with_unsaved_work(ws_manager)
        taker = await _open_tab(ws_manager, "h2")
        ownership.force_takeover("h2", "Holder Two")
        _refused()
        await _report_draft(ws_manager, taker, "h2", dirty=False)

        _assistant_claims()

        assert ownership.get_holder() == MCP_HOLDER

    async def test_a_tab_that_took_over_reports_unsaved_work_of_its_own(
        self, ws_manager: WebSocketManager
    ) -> None:
        await _tab_with_unsaved_work(ws_manager)
        taker = await _open_tab(ws_manager, "h2")
        ownership.force_takeover("h2", "Holder Two")
        _refused()
        await _report_draft(ws_manager, taker, "h2", dirty=True)

        _refused()

        assert ownership.get_holder()["id"] == "h2"


class TestNothingToKeep:
    """A tab pushed out with no unsaved work never keeps an assistant out."""

    async def test_a_clean_tab_pushed_out_blocks_nobody(self, ws_manager: WebSocketManager) -> None:
        await _open_tab(ws_manager, "h1")
        ownership.claim("h1", "Holder One")
        ownership.force_takeover("r1", "Caller With No Tab")

        _assistant_claims()

        assert ownership.get_holder() == MCP_HOLDER
