"""Breakpoints and the paused Block on the session read (REQ-3.2.2.3)."""

from typing import Any

import pytest
from fastapi.testclient import TestClient

from wavecore.api.services.workbench import _common as wb_common
from wavecore.api.services.workbench import service as workbench_service

USER_ID = wb_common.DEFAULT_USER_ID


def _seed_session(**overrides: Any) -> str:
    session_id = "sess-debug-1"
    session: dict[str, Any] = {
        "session_id": session_id,
        "status": "paused",
        "test_id": "test-1",
        "test_name": "Checkout flow",
        "websocket_topic": f"workbench:{session_id}",
        "current_block": None,
        "progress": {"current": 1, "total": 3, "percentage": 33.3},
        "block_states": {"block-a": "passed"},
        "breakpoints": {"block-b", "block-c"},
        "paused_node_id": "block-b",
        "execution_id": None,
        "parent_execution_id": None,
        "error": None,
    }
    session.update(overrides)
    wb_common._workbench_sessions[session_id] = session
    wb_common._user_active_session[USER_ID] = session_id
    return session_id


class TestSessionReadDebugState:
    def test_paused_session_carries_its_breakpoints(self) -> None:
        _seed_session()
        result = workbench_service.get_session_for_user()
        assert result is not None
        assert result["status"] == "paused"

        assert sorted(result["breakpoints"]) == ["block-b", "block-c"]

    def test_paused_session_carries_the_paused_block(self) -> None:
        _seed_session()

        assert workbench_service.get_session_for_user()["paused_node_id"] == "block-b"

    def test_running_session_has_no_paused_block(self) -> None:
        _seed_session(status="running", paused_node_id=None)
        result = workbench_service.get_session_for_user()
        assert result is not None
        assert result["status"] == "running"

        assert result["paused_node_id"] is None
        assert sorted(result["breakpoints"]) == ["block-b", "block-c"]

    def test_session_without_breakpoints_reads_an_empty_list(self) -> None:
        _seed_session(status="running", breakpoints=set(), paused_node_id=None)

        assert workbench_service.get_session_for_user()["breakpoints"] == []

    @pytest.mark.parametrize("breakpoints", [set(), {"block-b"}], ids=["none", "one"])
    def test_a_debug_run_reads_as_one_whatever_breakpoints_it_holds(
        self, breakpoints: set[str]
    ) -> None:
        _seed_session(debugs_run=True, breakpoints=breakpoints)

        assert workbench_service.get_session_for_user()["debugs_run"] is True

    def test_a_session_that_does_not_say_it_debugs_reads_as_a_plain_run(self) -> None:
        _seed_session(breakpoints=set(), paused_node_id=None)

        assert workbench_service.get_session_for_user()["debugs_run"] is False


class TestSessionRouteDebugState:
    @pytest.fixture
    def client(self) -> TestClient:
        from wavecore.api.app import app

        return TestClient(app)

    def test_route_returns_breakpoints_as_a_list_and_the_paused_block(
        self, client: TestClient
    ) -> None:
        _seed_session()

        response = client.get("/workbench/session")

        assert response.status_code == 200
        data = response.json()["data"]
        assert sorted(data["breakpoints"]) == ["block-b", "block-c"]
        assert data["paused_node_id"] == "block-b"

    @pytest.mark.parametrize("debugs_run", [True, False])
    def test_route_says_whether_the_run_debugs(self, client: TestClient, debugs_run: bool) -> None:
        _seed_session(debugs_run=debugs_run, breakpoints=set())

        response = client.get("/workbench/session")

        assert response.status_code == 200
        assert response.json()["data"]["debugs_run"] is debugs_run
