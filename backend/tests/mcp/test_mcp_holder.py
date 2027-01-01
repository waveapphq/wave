"""MCP holder label + MCP-kind session ownership.

Covers wavecore.mcp.state.mcp_holder_label and the MCP-holder branches of
wavecore.api.services.workbench.ownership (mcp-kind claim projection, graceful
handoff on release-after-request, forced take-over, and request outcome by
holder kind).
"""

import contextlib
import json
from collections.abc import Generator
from types import SimpleNamespace
from typing import Any
from unittest.mock import patch

import pytest


@pytest.fixture(autouse=True)
def _reset_ownership() -> Generator[None, None, None]:
    _clear_ownership()
    yield
    _clear_ownership()


def _clear_ownership() -> None:
    with contextlib.suppress(ImportError):
        from wavecore.api.services.workbench import ownership

        ownership.clear()


class TestMcpHolderLabel:
    async def test_known_session_label_is_client_mcp(self) -> None:
        from wavecore.mcp import state as mcp_state

        mcp_state.register_session("s1", "claude-code", "2.1.0", "127.0.0.1")

        assert mcp_state.mcp_holder_label("s1") == "claude-code (MCP)"

    async def test_unknown_session_falls_back_to_client_mcp(self) -> None:
        from wavecore.mcp import state as mcp_state

        assert mcp_state.mcp_holder_label("ghost") == "client (MCP)"

    async def test_label_always_ends_with_mcp_suffix(self) -> None:
        from wavecore.mcp import state as mcp_state

        mcp_state.register_session("s1", "claude-code", "2.1.0", "127.0.0.1")

        assert mcp_state.mcp_holder_label("s1").endswith(" (MCP)")


class TestMcpClaims:
    async def test_mcp_claim_records_mcp_kind_and_label(self) -> None:
        from wavecore.api.services.workbench import ownership
        from wavecore.mcp import state as mcp_state

        mcp_state.register_session("s1", "claude-code", "2.1.0", "127.0.0.1")
        with patch.object(ownership, "_emit"):
            ownership.claim("s1", mcp_state.mcp_holder_label("s1"), "mcp")

        holder = ownership.get_holder()
        assert holder is not None
        assert holder["kind"] == "mcp"
        assert holder["label"].endswith(" (MCP)")

    async def test_get_ownership_projects_the_mcp_holder(self) -> None:
        from wavecore.api.services.workbench import ownership
        from wavecore.mcp import state as mcp_state

        mcp_state.register_session("s1", "claude-code", "2.1.0", "127.0.0.1")
        with patch.object(ownership, "_emit"):
            ownership.claim("s1", mcp_state.mcp_holder_label("s1"), "mcp")

        assert ownership.get_ownership()["holder"]["kind"] == "mcp"


class TestGracefulReleaseAfterRequest:
    async def test_release_after_request_hands_over(self) -> None:
        from wavecore.api.services.workbench import ownership
        from wavecore.mcp import state as mcp_state

        mcp_state.register_session("s1", "claude-code", "2.1.0", "127.0.0.1")
        with patch.object(ownership, "_emit"):
            ownership.claim("s1", mcp_state.mcp_holder_label("s1"), "mcp")
            request = ownership.request_takeover("r1", "Ashley")
            assert request["outcome"] == "awaiting_release"

            result = ownership.release("s1", "handoff")

        holder = result["holder"]
        assert holder is not None
        assert holder["id"] == "r1"
        assert holder["kind"] == "person"


class TestForceOverAnAssistant:
    """The assistant is out for good; what it streamed stays as an ordinary unsaved draft."""

    async def test_a_forced_take_over_keeps_no_record_of_the_assistant(self) -> None:
        from wavecore.api.services.workbench import ownership
        from wavecore.mcp import state as mcp_state

        mcp_state.register_session("s1", "claude-code", "2.1.0", "127.0.0.1")
        with patch.object(ownership, "_emit"):
            ownership.claim("s1", mcp_state.mcp_holder_label("s1"), "mcp")
            frame = ownership.apply_draft(
                "s1", {"nodes": [{"id": "n1"}], "edges": [], "variables": {}, "dirty": True}
            )
            result = ownership.force_takeover("r1", "Ashley")

        assert result["holder"]["id"] == "r1"
        assert ownership.get_shared_draft() == frame
        assert [name for name in vars(ownership) if "suspended" in name] == []


class TestRunHeldWrite:
    async def test_write_runs_while_holding_and_releases(self) -> None:
        from wavecore.api.services.workbench import ownership
        from wavecore.mcp import state as mcp_state
        from wavecore.mcp.tools import author

        mcp_state.register_session("s1", "claude-code", "2.1.0", "127.0.0.1")
        seen: dict[str, Any] = {}

        def write() -> dict[str, Any]:
            seen["holder"] = ownership.get_holder()
            return {"created": True}

        with patch.object(ownership, "_emit"):
            result = author.run_held_write("s1", "created", write)

        assert result == {"created": True}
        assert seen["holder"] == {"id": "s1", "label": "claude-code (MCP)", "kind": "mcp"}
        assert ownership.get_holder() is None

    async def test_without_session_id_uses_the_fallback_identity(self) -> None:
        from wavecore.api.services.workbench import ownership
        from wavecore.mcp.tools import author

        seen: dict[str, Any] = {}

        def write() -> dict[str, Any]:
            seen["holder"] = ownership.get_holder()
            return {"created": True}

        with patch.object(ownership, "_emit"):
            author.run_held_write(None, "created", write)

        assert seen["holder"] == {"id": "mcp", "label": "client (MCP)", "kind": "mcp"}

    async def test_held_by_another_returns_finding_without_writing(self) -> None:
        from wavecore.api.services.workbench import ownership
        from wavecore.mcp.tools import author

        with patch.object(ownership, "_emit"):
            ownership.claim("u1", "User One", "person")
            # A dirty holder never auto-yields, so the claim still conflicts.
            ownership.set_holder_dirty("u1", True)

            result = author.run_held_write(
                "s1", "created", lambda: pytest.fail("write must not run")
            )

        assert result["created"] is False
        assert result["findings"] == [
            {
                "step": "test",
                "code": "SESSION_HELD",
                "severity": "error",
                "problem": "The workbench session is already held",
                "fix": author.SESSION_HELD_FIX,
            }
        ]
        assert ownership.get_holder() == {"id": "u1", "label": "User One", "kind": "person"}

    async def test_pending_takeover_is_granted_after_the_write(self) -> None:
        from wavecore.api.services.workbench import ownership
        from wavecore.mcp import state as mcp_state
        from wavecore.mcp.tools import author

        mcp_state.register_session("s1", "claude-code", "2.1.0", "127.0.0.1")

        def write() -> dict[str, Any]:
            ownership.request_takeover("r1", "Ashley")
            return {"created": True}

        with patch.object(ownership, "_emit"):
            result = author.run_held_write("s1", "created", write)

        assert result == {"created": True}
        holder = ownership.get_holder()
        assert holder is not None
        assert holder["id"] == "r1"

    async def test_forced_displacement_mid_write_is_tolerated(self) -> None:
        from wavecore.api.services.workbench import ownership
        from wavecore.mcp import state as mcp_state
        from wavecore.mcp.tools import author

        mcp_state.register_session("s1", "claude-code", "2.1.0", "127.0.0.1")

        def write() -> dict[str, Any]:
            ownership.force_takeover("r1", "Ashley")
            return {"created": True}

        with patch.object(ownership, "_emit"):
            result = author.run_held_write("s1", "created", write)

        assert result == {"created": True}
        holder = ownership.get_holder()
        assert holder is not None
        assert holder["id"] == "r1"


RUN_IN_THE_WORKBENCH: dict[str, Any] = {
    "session_id": "live-session-1",
    "test_id": "test-1",
    "test_name": "Nightly Smoke",
    "environment_id": "env-1",
    "environment_name": "Staging",
    "status": "running",
}
RUN_REFUSAL = {
    "step": "test",
    "code": "SESSION_HELD",
    "severity": "error",
    "problem": "Another run is in progress",
    "fix": "Wait for it to end or ask the person to stop it, then retry.",
}
UNSAVED_WORK_REFUSAL = {
    "step": "test",
    "code": "SESSION_HELD",
    "severity": "error",
    "problem": "The workbench session is already held",
    "fix": (
        "Another editor currently holds the workbench session. Ask them to release "
        "it or hand it over, then retry."
    ),
}


def _workbench_session(status: str, **lineage: Any) -> None:
    """The user's Workbench session with its run in ``status``."""
    from wavecore.api.services.workbench import _common as wb_common

    session_id = "live-session-1"
    wb_common._workbench_sessions[session_id] = {
        "session_id": session_id,
        "status": status,
        "execution_id": None,
        "parent_execution_id": None,
        **lineage,
    }
    wb_common._user_active_session[wb_common.DEFAULT_USER_ID] = session_id


@pytest.mark.usefixtures("clear_execution_state")
class TestARefusedFastWriteSaysWhatBlocksIt:
    """A run in the Workbench has a refusal of its own; anything else keeps today's."""

    @staticmethod
    def _write(result_key: str) -> dict[str, Any]:
        from wavecore.mcp.tools import author

        result: dict[str, Any] = author.run_held_write(
            "s1", result_key, lambda: pytest.fail("write must not run")
        )
        return result

    @pytest.mark.parametrize("result_key", ["created", "amended"])
    @pytest.mark.parametrize("status", ["running", "paused"])
    async def test_a_persons_run_is_named_as_the_reason(self, status: str, result_key: str) -> None:
        from wavecore.api.services.workbench import ownership

        _workbench_session(status)
        with patch.object(ownership, "_emit"):
            ownership.claim("u1", "User One", "person")
            ownership.set_run_state(RUN_IN_THE_WORKBENCH)

            result = self._write(result_key)

        assert result == {result_key: False, "findings": [RUN_REFUSAL]}
        assert ownership.get_holder() == {"id": "u1", "label": "User One", "kind": "person"}

    async def test_the_run_of_another_assistant_is_named_too(self) -> None:
        from wavecore.api.services.workbench import ownership

        _workbench_session("running", execution_id="live-session-1")
        with patch.object(ownership, "_emit"):
            ownership.claim("s2", "other-client (MCP)", "mcp")
            ownership.set_run_state(RUN_IN_THE_WORKBENCH)

            result = self._write("created")

        assert result == {"created": False, "findings": [RUN_REFUSAL]}

    async def test_unsaved_work_keeps_its_text_after_the_run_and_during_a_suite_run(self) -> None:
        from wavecore.api.services.workbench import ownership

        _workbench_session("running")
        with patch.object(ownership, "_emit"):
            ownership.claim("u1", "User One", "person")
            ownership.set_holder_dirty("u1", True)
            ownership.set_run_state(RUN_IN_THE_WORKBENCH)
            during_the_run = self._write("created")
            ownership.set_run_state(None)
            _workbench_session("passed")
            after_the_run = self._write("created")
            _workbench_session("running", parent_execution_id="suite-execution-1")
            during_a_suite_run = self._write("created")

        assert during_the_run["findings"] == [RUN_REFUSAL]
        assert after_the_run["findings"] == [UNSAVED_WORK_REFUSAL]
        assert during_a_suite_run["findings"] == [UNSAVED_WORK_REFUSAL]

    @pytest.mark.parametrize("result_key", ["created", "amended"])
    @pytest.mark.parametrize("status", ["running", "paused"])
    async def test_a_persons_function_run_keeps_the_session_with_the_person(
        self, status: str, result_key: str
    ) -> None:
        from wavecore.api.services.workbench import ownership

        # A Function's run is never announced on the slot, so only the session tells of it.
        _workbench_session(status, scope_mode="function", started_by="person")
        with patch.object(ownership, "_emit"):
            ownership.claim("u1", "User One", "person")
            assert ownership.get_run_state() is None

            result = self._write(result_key)

        assert result == {result_key: False, "findings": [RUN_REFUSAL]}
        assert ownership.get_holder() == {"id": "u1", "label": "User One", "kind": "person"}


class TestAFastWriteDuringItsOwnRun:
    """The write ends only a holding it began, and the tab is told that something was written."""

    async def test_the_run_keeps_the_session(self) -> None:
        from wavecore.api.services.workbench import ownership
        from wavecore.mcp.tools import author

        with patch.object(ownership, "_emit") as mock_emit:
            ownership.claim("s1", "claude-code (MCP)", "mcp")
            ownership.set_run_state(RUN_IN_THE_WORKBENCH)
            mock_emit.reset_mock()

            result = author.run_held_write("s1", "created", lambda: {"created": True})

        assert result == {"created": True}
        assert ownership.get_holder() == {"id": "s1", "label": "claude-code (MCP)", "kind": "mcp"}
        assert ownership.get_run_state() == RUN_IN_THE_WORKBENCH
        mock_emit.assert_not_called()


class TestSessionIdFromContext:
    async def test_without_context_is_none(self) -> None:
        from wavecore.mcp import server as mcp_server

        assert mcp_server._session_id_from(None) is None

    async def test_reads_the_session_header(self) -> None:
        from wavecore.mcp import server as mcp_server

        ctx = SimpleNamespace(headers={"mcp-session-id": "s9"})
        assert mcp_server._session_id_from(ctx) == "s9"

    async def test_context_outside_a_request_is_none(self) -> None:
        from mcp.server.mcpserver import Context

        from wavecore.mcp import server as mcp_server

        assert mcp_server._session_id_from(Context()) is None

    async def test_transport_without_headers_is_none(self) -> None:
        from wavecore.mcp import server as mcp_server

        ctx = SimpleNamespace(headers=None)
        assert mcp_server._session_id_from(ctx) is None

    async def test_absent_header_is_none(self) -> None:
        from wavecore.mcp import server as mcp_server

        ctx = SimpleNamespace(headers={})
        assert mcp_server._session_id_from(ctx) is None


class TestClientNameFromContext:
    async def test_without_context_is_none(self) -> None:
        from wavecore.mcp import server as mcp_server

        assert mcp_server._client_name_from(None) is None

    async def test_context_outside_a_request_is_none(self) -> None:
        from mcp.server.mcpserver import Context

        from wavecore.mcp import server as mcp_server

        assert mcp_server._client_name_from(Context()) is None

    async def test_reads_the_client_info_name(self) -> None:
        from wavecore.mcp import server as mcp_server

        info = SimpleNamespace(name="claude-code")
        session = SimpleNamespace(client_params=SimpleNamespace(client_info=info))
        assert mcp_server._client_name_from(SimpleNamespace(session=session)) == "claude-code"


class TestAuthoringToolWrappers:
    async def test_create_wrapper_writes_through_the_held_slot(self) -> None:
        from wavecore.api.services.workbench import ownership
        from wavecore.mcp import server as mcp_server
        from wavecore.mcp.tools import author

        with (
            patch.object(ownership, "_emit"),
            patch.object(
                author, "create_test_from_recipe", return_value={"created": True}
            ) as mock_create,
        ):
            result = mcp_server._create_test_from_recipe_tool("recipe-text")

        mock_create.assert_called_once_with("recipe-text")
        assert result == {"created": True}
        assert ownership.get_holder() is None

    async def test_amend_wrapper_writes_through_the_held_slot(self) -> None:
        from wavecore.api.services.workbench import ownership
        from wavecore.mcp import server as mcp_server
        from wavecore.mcp.tools import author

        with (
            patch.object(ownership, "_emit"),
            patch.object(
                author, "amend_test_from_recipe", return_value={"amended": True}
            ) as mock_amend,
        ):
            result = mcp_server._amend_test_from_recipe_tool("ref-1", "recipe-text")

        mock_amend.assert_called_once_with("ref-1", "recipe-text")
        assert result == {"amended": True}
        assert ownership.get_holder() is None

    async def test_build_wrapper_injects_the_session_id(self) -> None:
        from wavecore.mcp import server as mcp_server
        from wavecore.mcp.tools import watch

        with patch.object(
            watch, "build_test_from_recipe", return_value={"built": True}
        ) as mock_build:
            result = await mcp_server._build_test_from_recipe_tool("recipe-text")

        mock_build.assert_awaited_once_with("recipe-text", session_id=None)
        assert result == {"built": True}

    async def test_watched_change_wrapper_injects_the_session_id(self) -> None:
        from wavecore.mcp import server as mcp_server
        from wavecore.mcp.tools import watch

        ctx = SimpleNamespace(headers={"mcp-session-id": "s9"})
        with patch.object(
            watch, "amend_test_live_from_recipe", return_value={"amended": True}
        ) as mock_change:
            result = await mcp_server._amend_test_live_from_recipe_tool(
                "ref-1", "recipe-text", ctx=ctx
            )

        mock_change.assert_awaited_once_with("ref-1", "recipe-text", session_id="s9")
        assert result == {"amended": True}

    async def test_the_watched_change_is_offered_with_the_fast_amends_arguments(self) -> None:
        from wavecore.mcp import server as mcp_server

        tools = {tool.name: tool for tool in await mcp_server._build_server().list_tools()}

        watched = tools["amend_test_live_from_recipe"]
        fast = tools["amend_test_from_recipe"]
        assert sorted(watched.input_schema["properties"]) == ["recipe", "test_ref"]
        assert sorted(watched.input_schema["properties"]) == sorted(fast.input_schema["properties"])


@pytest.fixture
def connected_tab() -> Generator[Any, None, None]:
    """A live manager the slot reads, and a coroutine opening a tab identified by its id."""
    from unittest.mock import AsyncMock, MagicMock

    from fastapi import WebSocket

    from wavecore.api.app import app
    from wavecore.api.websocket import WebSocketManager, session_registry

    original = getattr(app.state, "ws_manager", None)
    manager = WebSocketManager()
    app.state.ws_manager = manager

    async def open_tab(holder_id: str) -> None:
        socket = AsyncMock(spec=WebSocket)
        socket.__len__ = MagicMock(return_value=1)
        conn = await manager.connect(socket)
        await manager.handle_message(conn, json.dumps({"type": "identify", "holderId": holder_id}))

    yield open_tab
    app.state.ws_manager = original
    session_registry.clear_sessions()


class TestEveryAssistantReleaseHandsBack:
    """A fast write and a finished run give the slot back to the tab that gave way."""

    async def test_a_fast_write_hands_the_slot_back(self, connected_tab: Any) -> None:
        from wavecore.api.services.workbench import ownership
        from wavecore.mcp.tools import author

        await connected_tab("h1")
        with patch.object(ownership, "_emit"):
            ownership.claim("h1", "Holder One")

            author.run_held_write("s1", "amended", lambda: {"amended": True})

        assert ownership.get_holder() == {"id": "h1", "label": "Holder One", "kind": "person"}

    async def test_a_finished_run_hands_the_slot_back(self, connected_tab: Any) -> None:
        from wavecore.api.services.workbench import ownership
        from wavecore.mcp.tools import run as run_tools

        await connected_tab("h1")
        with patch.object(ownership, "_emit"):
            ownership.claim("h1", "Holder One")
            ownership.claim("s1", "claude-code (MCP)", "mcp")

            run_tools._release_run_slot("s1")

        assert ownership.get_holder() == {"id": "h1", "label": "Holder One", "kind": "person"}

    async def test_the_hand_back_after_a_run_says_that_the_assistant_wrote_during_it(
        self, connected_tab: Any
    ) -> None:
        from wavecore.api.services.workbench import ownership
        from wavecore.mcp.tools import author

        person = {"id": "h1", "label": "Holder One", "kind": "person"}
        await connected_tab("h1")
        with patch.object(ownership, "_emit") as mock_emit:
            ownership.claim("h1", "Holder One")
            ownership.claim("s1", "claude-code (MCP)", "mcp")
            ownership.set_run_state(RUN_IN_THE_WORKBENCH)
            author.run_held_write("s1", "amended", lambda: {"amended": True})
            assert ownership.get_holder()["id"] == "s1"
            ownership.set_run_state(None)
            mock_emit.reset_mock()

            ownership.release("s1", "handoff")

        mock_emit.assert_called_once_with(
            {"event": "holder_changed", "holder": person, "reason": "handoff", "wrote": True}
        )

    async def test_a_later_hand_back_does_not_carry_an_older_write(
        self, connected_tab: Any
    ) -> None:
        from wavecore.api.services.workbench import ownership
        from wavecore.mcp.tools import author

        await connected_tab("h1")
        with patch.object(ownership, "_emit") as mock_emit:
            ownership.claim("h1", "Holder One")
            author.run_held_write("s1", "amended", lambda: {"amended": True})
            first = mock_emit.call_args.args[0]
            ownership.claim("s1", "claude-code (MCP)", "mcp")
            ownership.release("s1", "handoff")
            second = mock_emit.call_args.args[0]

        assert first.get("wrote") is True
        assert "wrote" not in second

    @pytest.mark.parametrize("result_key", ["created", "amended"])
    async def test_a_fast_write_that_saved_nothing_hands_back_with_no_wrote_mark(
        self, connected_tab: Any, result_key: str
    ) -> None:
        from wavecore.api.services.workbench import ownership
        from wavecore.mcp.tools import author

        person = {"id": "h1", "label": "Holder One", "kind": "person"}
        await connected_tab("h1")
        with patch.object(ownership, "_emit") as mock_emit:
            ownership.claim("h1", "Holder One")
            result = author.run_held_write("s1", result_key, lambda: {result_key: False})

        assert result == {result_key: False}
        assert mock_emit.call_args.args[0] == {
            "event": "holder_changed",
            "holder": person,
            "reason": "handoff",
        }


class TestRequestOutcomeByKind:
    async def test_request_against_an_mcp_holder_awaits_release(self) -> None:
        from wavecore.api.services.workbench import ownership
        from wavecore.mcp import state as mcp_state

        mcp_state.register_session("s1", "claude-code", "2.1.0", "127.0.0.1")
        with patch.object(ownership, "_emit"):
            ownership.claim("s1", mcp_state.mcp_holder_label("s1"), "mcp")
            result = ownership.request_takeover("r1", "Ashley")

        assert result["outcome"] == "awaiting_release"

    async def test_request_against_a_person_holder_awaits_approval(self) -> None:
        from wavecore.api.services.workbench import ownership

        with patch.object(ownership, "_emit"):
            ownership.claim("p1", "Will", "person")
            result = ownership.request_takeover("r1", "Ashley")

        assert result["outcome"] == "awaiting_approval"
