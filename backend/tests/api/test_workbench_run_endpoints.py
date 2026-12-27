"""Unit tests for Workbench Run endpoint (V-CANVAS-14 / REQ-3.2.1.1).

This module tests the ephemeral Workbench execution endpoint that enables users
to run workflows directly from the canvas during test development. Unlike tracked
executions, Workbench runs do NOT create Execution entities.

Focus: WAVE-specific business logic, NOT library validation (Pydantic/FastAPI).
"""

import uuid
from collections.abc import Generator
from typing import Any
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from tests.api.error_reply_support import assert_error_reply, assert_internal_error
from wavecore.api.exceptions import NotFoundException, ValidationException


class TestWorkbenchRunEndpoint:
    """Test suite for POST /workbench/run endpoint."""

    @pytest.fixture
    def client(self) -> TestClient:
        """Create FastAPI test client."""
        from wavecore.api.app import app

        return TestClient(app)

    @pytest.fixture
    def valid_test_id(self) -> str:
        """Return a valid test UUID."""
        return str(uuid.uuid4())

    @pytest.fixture
    def valid_environment_id(self) -> str:
        """Return a valid environment UUID."""
        return str(uuid.uuid4())

    # =========================================================================
    # Core WAVE Functionality: Ephemeral Execution
    # =========================================================================

    def test_workbench_run_returns_session_id_for_websocket_subscription(
        self, client: TestClient, valid_test_id: str, valid_environment_id: str
    ) -> None:
        """Test that workbench run returns session_id for WebSocket event subscription."""
        with patch(
            "wavecore.api.routes.workbench.workbench_service.start_workbench_run"
        ) as mock_run:
            session_id = str(uuid.uuid4())
            mock_run.return_value = {
                "session_id": session_id,
                "status": "running",
                "test_id": valid_test_id,
                "environment_id": valid_environment_id,
                "debug_mode": False,
                "websocket_topic": f"workbench:{session_id}",
                "warnings": [],
            }

            response = client.post(
                "/workbench/run",
                json={
                    "test_id": valid_test_id,
                    "environment_id": valid_environment_id,
                },
            )

            assert response.status_code == 200
            data = response.json()
            assert data["success"] is True
            # Session ID for ephemeral run (NOT execution_id)
            assert data["data"]["session_id"] == session_id
            # WebSocket topic for subscribing to execution events
            assert data["data"]["websocket_topic"] == f"workbench:{session_id}"
            # Must NOT contain execution_id (that's for tracked executions)
            assert "execution_id" not in data["data"]

    def test_workbench_run_with_client_provided_session_id(
        self, client: TestClient, valid_test_id: str, valid_environment_id: str
    ) -> None:
        """Test V-CANVAS-04: Client can provide session_id to subscribe to WebSocket before run
        starts.
        """
        client_session_id = str(uuid.uuid4())
        with patch(
            "wavecore.api.routes.workbench.workbench_service.start_workbench_run"
        ) as mock_run:
            mock_run.return_value = {
                "session_id": client_session_id,
                "status": "running",
                "test_id": valid_test_id,
                "environment_id": valid_environment_id,
                "websocket_topic": f"workbench:{client_session_id}",
                "warnings": [],
            }

            response = client.post(
                "/workbench/run",
                json={
                    "test_id": valid_test_id,
                    "environment_id": valid_environment_id,
                    "session_id": client_session_id,
                },
            )

            assert response.status_code == 200
            data = response.json()
            # Server uses the client-provided session_id
            assert data["data"]["session_id"] == client_session_id
            assert data["data"]["websocket_topic"] == f"workbench:{client_session_id}"
            from wavecore.api.services.workbench import service as workbench_service

            mock_run.assert_called_once()
            sent = mock_run.call_args.kwargs
            expected = {
                "test_id": valid_test_id,
                "environment_id": valid_environment_id,
                "session_id": client_session_id,
                "skipped_node_ids": None,
                "debug": workbench_service.DebugRunOptions(
                    breakpoints=None,
                    options=None,
                ),
                "target": workbench_service.RunTarget(),
                "scope": workbench_service.ScopedRunOptions(
                    mode="test",
                    function_node_id=None,
                ),
                "workflow": None,
                "variables": None,
                "function_variables": [],
            }
            assert {**sent, **expected} == sent

    # =========================================================================
    # Entity Resolution: Test and Environment Lookup
    # =========================================================================

    def test_workbench_run_returns_404_when_test_not_found(
        self, client: TestClient, valid_test_id: str, valid_environment_id: str
    ) -> None:
        """Test that workbench run returns 404 when test entity doesn't exist."""
        with patch(
            "wavecore.api.routes.workbench.workbench_service.start_workbench_run"
        ) as mock_run:
            mock_run.side_effect = NotFoundException(f"Test with ID '{valid_test_id}' not found")

            response = client.post(
                "/workbench/run",
                json={
                    "test_id": valid_test_id,
                    "environment_id": valid_environment_id,
                },
            )

            assert_error_reply(
                response, 404, "NOT_FOUND", f"Test with ID '{valid_test_id}' not found"
            )

    def test_workbench_run_returns_404_when_environment_not_found(
        self, client: TestClient, valid_test_id: str, valid_environment_id: str
    ) -> None:
        """Test that workbench run returns 404 when environment doesn't exist."""
        with patch(
            "wavecore.api.routes.workbench.workbench_service.start_workbench_run"
        ) as mock_run:
            mock_run.side_effect = NotFoundException(
                f"Environment with ID '{valid_environment_id}' not found"
            )

            response = client.post(
                "/workbench/run",
                json={
                    "test_id": valid_test_id,
                    "environment_id": valid_environment_id,
                },
            )

            assert_error_reply(
                response,
                404,
                "NOT_FOUND",
                f"Environment with ID '{valid_environment_id}' not found",
            )

    # =========================================================================
    # Run Warnings
    # =========================================================================

    def test_workbench_run_passes_warnings_through_without_blocking(
        self, client: TestClient, valid_test_id: str, valid_environment_id: str
    ) -> None:
        """A warning in the run result reaches the client and the run goes on."""
        with patch(
            "wavecore.api.routes.workbench.workbench_service.start_workbench_run"
        ) as mock_run:
            mock_run.return_value = {
                "session_id": str(uuid.uuid4()),
                "status": "running",
                "test_id": valid_test_id,
                "environment_id": valid_environment_id,
                "debug_mode": False,
                "websocket_topic": f"workbench:{str(uuid.uuid4())}",
                "warnings": [
                    {
                        "type": "SCOPED_RUN_ADVISORY",
                        "message": "Clean scope state - the Function ran with declared "
                        "default values for its inputs (no prior Test run to inherit from).",
                    },
                ],
            }

            response = client.post(
                "/workbench/run",
                json={
                    "test_id": valid_test_id,
                    "environment_id": valid_environment_id,
                },
            )

            assert response.status_code == 200
            data = response.json()
            assert data["data"]["status"] == "running"
            assert data["data"]["warnings"] == mock_run.return_value["warnings"]

    # =========================================================================
    # Test Validation: Workflow Must Have Blocks
    # =========================================================================

    def test_workbench_run_returns_400_when_test_has_no_workflow_blocks(
        self, client: TestClient, valid_test_id: str, valid_environment_id: str
    ) -> None:
        """Test that workbench run fails when test has no executable blocks.

        A test must have at least one workflow block to be executable.
        """
        with patch(
            "wavecore.api.routes.workbench.workbench_service.start_workbench_run"
        ) as mock_run:
            mock_run.side_effect = ValidationException(
                "Test must have at least one workflow block defined"
            )

            response = client.post(
                "/workbench/run",
                json={
                    "test_id": valid_test_id,
                    "environment_id": valid_environment_id,
                },
            )

            assert_error_reply(
                response,
                400,
                "VALIDATION_ERROR",
                "Test must have at least one workflow block defined",
            )

    # =========================================================================
    # UUID Validation
    # =========================================================================

    def test_workbench_run_returns_400_for_invalid_test_id_uuid_format(
        self, client: TestClient, valid_environment_id: str
    ) -> None:
        """Test that workbench run fails with invalid test_id UUID format."""
        response = client.post(
            "/workbench/run",
            json={
                "test_id": "not-a-valid-uuid",
                "environment_id": valid_environment_id,
            },
        )

        assert response.status_code == 400
        data = response.json()
        assert data["success"] is False
        assert data["error"]["code"] == "VALIDATION_ERROR"
        assert "Invalid UUID format for test_id" in data["error"]["message"]

    def test_workbench_run_returns_400_for_invalid_environment_id_uuid_format(
        self, client: TestClient, valid_test_id: str
    ) -> None:
        """Test that workbench run fails with invalid environment_id UUID format."""
        response = client.post(
            "/workbench/run",
            json={
                "test_id": valid_test_id,
                "environment_id": "invalid-env-uuid",
            },
        )

        assert response.status_code == 400
        data = response.json()
        assert data["success"] is False
        assert data["error"]["code"] == "VALIDATION_ERROR"
        assert "Invalid UUID format for environment_id" in data["error"]["message"]


class TestWorkbenchStopEndpoint:
    """Test suite for POST /workbench/{session_id}/stop endpoint."""

    @pytest.fixture
    def client(self) -> TestClient:
        """Create FastAPI test client."""
        from wavecore.api.app import app

        return TestClient(app)

    @pytest.fixture
    def valid_session_id(self) -> str:
        """Return a valid session UUID."""
        return str(uuid.uuid4())

    def test_workbench_stop_terminates_running_session(
        self, client: TestClient, valid_session_id: str
    ) -> None:
        """Test that stop terminates a running workbench session."""
        with patch(
            "wavecore.api.routes.workbench.workbench_service.stop_workbench_run"
        ) as mock_stop:
            mock_stop.return_value = {
                "session_id": valid_session_id,
                "status": "stopped",
            }

            response = client.post(f"/workbench/{valid_session_id}/stop")

            assert response.status_code == 200
            data = response.json()
            assert data["data"]["status"] == "stopped"

    def test_workbench_stop_returns_404_when_session_not_found(
        self, client: TestClient, valid_session_id: str
    ) -> None:
        """Test that stop returns 404 for non-existent session."""
        with patch(
            "wavecore.api.routes.workbench.workbench_service.stop_workbench_run"
        ) as mock_stop:
            mock_stop.side_effect = NotFoundException(
                f"Workbench session '{valid_session_id}' not found"
            )

            response = client.post(f"/workbench/{valid_session_id}/stop")

            assert_error_reply(
                response, 404, "NOT_FOUND", f"Workbench session '{valid_session_id}' not found"
            )

    def test_workbench_stop_returns_400_for_invalid_session_id_uuid_format(
        self, client: TestClient
    ) -> None:
        """Test that stop returns 400 for invalid session_id UUID format."""
        response = client.post("/workbench/not-a-valid-uuid/stop")

        assert response.status_code == 400
        data = response.json()
        assert data["success"] is False
        assert data["error"]["code"] == "VALIDATION_ERROR"
        assert "Invalid UUID format for session_id" in data["error"]["message"]


class TestWorkbenchStatusEndpoint:
    """Test suite for GET /workbench/{session_id}/status endpoint."""

    @pytest.fixture
    def client(self) -> TestClient:
        """Create FastAPI test client."""
        from wavecore.api.app import app

        return TestClient(app)

    @pytest.fixture
    def valid_session_id(self) -> str:
        """Return a valid session UUID."""
        return str(uuid.uuid4())

    def test_workbench_status_returns_execution_progress(
        self, client: TestClient, valid_session_id: str
    ) -> None:
        """Test that status returns current execution progress for live updates."""
        with patch(
            "wavecore.api.routes.workbench.workbench_service.get_workbench_status"
        ) as mock_status:
            current_block_id = str(uuid.uuid4())
            mock_status.return_value = {
                "session_id": valid_session_id,
                "status": "running",
                "current_block": {
                    "block_id": current_block_id,
                    "block_name": "Execute SQL Query",
                },
                "progress": {
                    "current": 3,
                    "total": 10,
                    "percentage": 30.0,
                },
            }

            response = client.get(f"/workbench/{valid_session_id}/status")

            assert response.status_code == 200
            data = response.json()
            assert data["data"]["status"] == "running"
            assert data["data"]["current_block"]["block_id"] == current_block_id
            assert data["data"]["progress"]["percentage"] == 30.0

    def test_workbench_status_returns_404_when_session_not_found(
        self, client: TestClient, valid_session_id: str
    ) -> None:
        """Test that status returns 404 for non-existent or expired session."""
        with patch(
            "wavecore.api.routes.workbench.workbench_service.get_workbench_status"
        ) as mock_status:
            mock_status.return_value = None

            response = client.get(f"/workbench/{valid_session_id}/status")

            assert response.status_code == 404
            data = response.json()
            assert data["error"]["code"] == "NOT_FOUND"

    def test_workbench_status_returns_400_for_invalid_session_id_uuid_format(
        self, client: TestClient
    ) -> None:
        """Test that status returns 400 for invalid session_id UUID format."""
        response = client.get("/workbench/not-a-valid-uuid/status")

        assert response.status_code == 400
        data = response.json()
        assert data["success"] is False
        assert data["error"]["code"] == "VALIDATION_ERROR"
        assert "Invalid UUID format for session_id" in data["error"]["message"]


class TestWorkbenchSessionEndpoint:
    """Test suite for GET /workbench/session endpoint (session recovery).

    This endpoint enables frontend session recovery on mount. When the user
    navigates to the Workbench page (after refresh, navigation, or browser reopen),
    the frontend queries this endpoint to recover any active session state.
    """

    @pytest.fixture
    def client(self) -> TestClient:
        """Create FastAPI test client."""
        from wavecore.api.app import app

        return TestClient(app)

    # =========================================================================
    # Session Recovery: No Active Session
    # =========================================================================

    def test_workbench_session_returns_null_when_no_session_exists(
        self, client: TestClient
    ) -> None:
        """Test that GET /workbench/session returns null when user has no session.

        This is the normal case when user first opens Workbench or after a reset.
        """
        with patch(
            "wavecore.api.routes.workbench.workbench_service.get_session_for_user"
        ) as mock_get_session:
            mock_get_session.return_value = None

            response = client.get("/workbench/session")

            assert response.status_code == 200
            data = response.json()
            assert data["success"] is True
            assert data["data"] is None

    # =========================================================================
    # Session Recovery: Active Running Session
    # =========================================================================

    def test_workbench_session_returns_session_when_running(self, client: TestClient) -> None:
        """Test that GET /workbench/session returns session data when running.

        User refreshed page while execution was in progress - should recover state.
        """
        with patch(
            "wavecore.api.routes.workbench.workbench_service.get_session_for_user"
        ) as mock_get_session:
            session_id = str(uuid.uuid4())
            test_id = str(uuid.uuid4())
            mock_get_session.return_value = {
                "session_id": session_id,
                "status": "running",
                "test_id": test_id,
                "websocket_topic": f"workbench:{session_id}",
                "current_block": {
                    "block_id": "block-1",
                    "block_name": "Execute Query",
                },
                "progress": {
                    "current": 3,
                    "total": 10,
                    "percentage": 30.0,
                },
            }

            response = client.get("/workbench/session")

            assert response.status_code == 200
            data = response.json()
            assert data["success"] is True
            assert data["data"]["session_id"] == session_id
            assert data["data"]["status"] == "running"
            assert data["data"]["test_id"] == test_id
            assert data["data"]["websocket_topic"] == f"workbench:{session_id}"
            assert data["data"]["current_block"]["block_name"] == "Execute Query"
            assert data["data"]["progress"]["percentage"] == 30.0

    # =========================================================================
    # Session Recovery: Terminal States (passed, failed, stopped)
    # =========================================================================

    def test_workbench_session_returns_session_when_passed(self, client: TestClient) -> None:
        """Test that GET /workbench/session returns session data when passed.

        User refreshed after execution completed successfully - show results.
        """
        with patch(
            "wavecore.api.routes.workbench.workbench_service.get_session_for_user"
        ) as mock_get_session:
            session_id = str(uuid.uuid4())
            mock_get_session.return_value = {
                "session_id": session_id,
                "status": "passed",
                "test_id": str(uuid.uuid4()),
                "websocket_topic": f"workbench:{session_id}",
                "current_block": None,
                "progress": {"current": 5, "total": 5, "percentage": 100.0},
            }

            response = client.get("/workbench/session")

            assert response.status_code == 200
            data = response.json()
            assert data["data"]["status"] == "passed"

    def test_workbench_session_returns_session_when_failed(self, client: TestClient) -> None:
        """Test that GET /workbench/session returns session data when failed.

        User refreshed after execution failed - show error state.
        """
        with patch(
            "wavecore.api.routes.workbench.workbench_service.get_session_for_user"
        ) as mock_get_session:
            session_id = str(uuid.uuid4())
            mock_get_session.return_value = {
                "session_id": session_id,
                "status": "failed",
                "test_id": str(uuid.uuid4()),
                "websocket_topic": f"workbench:{session_id}",
                "error": "Connection timeout",
                "current_block": {"block_id": "block-2", "block_name": "SSH Connect"},
                "progress": {"current": 2, "total": 5, "percentage": 40.0},
            }

            response = client.get("/workbench/session")

            assert response.status_code == 200
            data = response.json()
            assert data["data"]["status"] == "failed"
            assert data["data"]["error"] == "Connection timeout"

    def test_workbench_session_returns_session_when_stopped(self, client: TestClient) -> None:
        """Test that GET /workbench/session returns session data when stopped.

        User manually stopped execution then refreshed - show stopped state.
        """
        with patch(
            "wavecore.api.routes.workbench.workbench_service.get_session_for_user"
        ) as mock_get_session:
            session_id = str(uuid.uuid4())
            mock_get_session.return_value = {
                "session_id": session_id,
                "status": "stopped",
                "test_id": str(uuid.uuid4()),
                "websocket_topic": f"workbench:{session_id}",
                "current_block": None,
                "progress": {"current": 3, "total": 5, "percentage": 60.0},
            }

            response = client.get("/workbench/session")

            assert response.status_code == 200
            data = response.json()
            assert data["data"]["status"] == "stopped"

    def test_workbench_session_serializes_when_internal_state_has_namespace_object(
        self, client: TestClient
    ) -> None:
        """GET /workbench/session must succeed even when the live
        session dict contains non-JSON-serializable runtime objects, such as the
        ``SystemObject`` the engine stores while a test runs.
        """
        from wavecore.api.services.workbench import _common as _wb_common
        from wavecore.core.system_object import SystemObject

        session_id = str(uuid.uuid4())
        test_id = str(uuid.uuid4())
        _wb_common._workbench_sessions[session_id] = {
            "session_id": session_id,
            "status": "passed",
            "test_id": test_id,
            "test_name": "Sample Test",
            "websocket_topic": f"workbench:{session_id}",
            "current_block": None,
            "progress": {"current": 5, "total": 5, "percentage": 100.0},
            "block_states": {"block-a": "passed"},
            "user_id": _wb_common.DEFAULT_USER_ID,
            "variables": {"system": SystemObject({"host": "localhost"})},
        }
        _wb_common._user_active_session[_wb_common.DEFAULT_USER_ID] = session_id

        try:
            response = client.get("/workbench/session")
            assert response.status_code == 200
            data = response.json()
            assert data["success"] is True
            assert data["data"]["session_id"] == session_id
            assert data["data"]["status"] == "passed"
            assert data["data"]["test_id"] == test_id
            assert data["data"]["block_states"] == {"block-a": "passed"}
            assert "variables" not in data["data"]
        finally:
            _wb_common._workbench_sessions.pop(session_id, None)
            _wb_common._user_active_session.pop(_wb_common.DEFAULT_USER_ID, None)

    def test_workbench_session_carries_the_lanes_each_block_took(self, client: TestClient) -> None:
        """A reload paints the lane wires from the lanes the run stored (REQ-3.2.2.15)."""
        from wavecore.api.services.workbench import _common as _wb_common

        session_id = str(uuid.uuid4())
        _wb_common._workbench_sessions[session_id] = {
            "session_id": session_id,
            "status": "passed",
            "test_id": str(uuid.uuid4()),
            "block_states": {"route": "passed", "join": "passed"},
            "lanes_taken": {"route": ["branch_0"]},
            "user_id": _wb_common.DEFAULT_USER_ID,
        }
        _wb_common._user_active_session[_wb_common.DEFAULT_USER_ID] = session_id

        try:
            data = client.get("/workbench/session").json()["data"]

            assert data["lanes_taken"] == {"route": ["branch_0"]}
        finally:
            _wb_common._workbench_sessions.pop(session_id, None)
            _wb_common._user_active_session.pop(_wb_common.DEFAULT_USER_ID, None)

    def test_workbench_session_of_a_run_that_took_no_lane_carries_none(
        self, client: TestClient
    ) -> None:
        from wavecore.api.services.workbench import _common as _wb_common

        session_id = str(uuid.uuid4())
        _wb_common._workbench_sessions[session_id] = {
            "session_id": session_id,
            "status": "passed",
            "test_id": str(uuid.uuid4()),
            "block_states": {"log": "passed"},
            "user_id": _wb_common.DEFAULT_USER_ID,
        }
        _wb_common._user_active_session[_wb_common.DEFAULT_USER_ID] = session_id

        try:
            data = client.get("/workbench/session").json()["data"]

            assert data["lanes_taken"] == {}
        finally:
            _wb_common._workbench_sessions.pop(session_id, None)
            _wb_common._user_active_session.pop(_wb_common.DEFAULT_USER_ID, None)


class TestWorkbenchClearSessionEndpoint:
    """Test suite for DELETE /workbench/session endpoint.

    This endpoint clears the current user's session, used for explicit reset
    or when frontend detects stale session state.
    """

    @pytest.fixture
    def client(self) -> TestClient:
        """Create FastAPI test client."""
        from wavecore.api.app import app

        return TestClient(app)

    def test_workbench_clear_session_removes_user_session(self, client: TestClient) -> None:
        """Test that DELETE /workbench/session clears the user's session."""
        with patch(
            "wavecore.api.routes.workbench.workbench_service.clear_session_for_user"
        ) as mock_clear:
            mock_clear.return_value = {"cleared": True}

            response = client.delete("/workbench/session")

            assert response.status_code == 200
            data = response.json()
            assert data["success"] is True
            mock_clear.assert_called_once()

    def test_workbench_clear_session_succeeds_when_no_session_exists(
        self, client: TestClient
    ) -> None:
        """Test that DELETE /workbench/session is idempotent (no error if no session).

        Clearing when no session exists should succeed - idempotent operation.
        """
        with patch(
            "wavecore.api.routes.workbench.workbench_service.clear_session_for_user"
        ) as mock_clear:
            mock_clear.return_value = {"cleared": False}

            response = client.delete("/workbench/session")

            assert response.status_code == 200
            data = response.json()
            assert data["success"] is True

    def test_workbench_clear_session_returns_500_on_service_error(self, client: TestClient) -> None:
        """Test that DELETE /workbench/session returns 500 on unexpected errors."""
        with patch(
            "wavecore.api.routes.workbench.workbench_service.clear_session_for_user"
        ) as mock_clear:
            mock_clear.side_effect = RuntimeError("Database connection lost")

            response = client.delete("/workbench/session")

            assert_internal_error(response, "Database connection lost")


class TestWorkbenchSkipUpdateEndpoint:
    """Test suite for POST /workbench/{session_id}/skip endpoint."""

    @pytest.fixture
    def client(self) -> TestClient:
        """Create FastAPI test client."""
        from wavecore.api.app import app

        return TestClient(app)

    @pytest.fixture
    def valid_session_id(self) -> str:
        """Return a valid session UUID."""
        return str(uuid.uuid4())

    def test_workbench_skip_update_succeeds_for_running_session(
        self, client: TestClient, valid_session_id: str
    ) -> None:
        """Test that skip update modifies skipped node IDs during execution."""
        with patch(
            "wavecore.api.routes.workbench.workbench_service.update_skipped_nodes"
        ) as mock_update:
            mock_update.return_value = {
                "session_id": valid_session_id,
                "skipped_node_ids": ["node-1", "node-2"],
            }

            response = client.post(
                f"/workbench/{valid_session_id}/skip",
                json={"skipped_node_ids": ["node-1", "node-2"]},
            )

            assert response.status_code == 200
            data = response.json()
            assert data["data"]["session_id"] == valid_session_id
            assert data["data"]["skipped_node_ids"] == ["node-1", "node-2"]

    def test_workbench_skip_update_returns_404_when_session_not_found(
        self, client: TestClient, valid_session_id: str
    ) -> None:
        """Test that skip update returns 404 for non-existent session."""
        with patch(
            "wavecore.api.routes.workbench.workbench_service.update_skipped_nodes"
        ) as mock_update:
            mock_update.side_effect = NotFoundException(
                f"Workbench session '{valid_session_id}' not found"
            )

            response = client.post(
                f"/workbench/{valid_session_id}/skip",
                json={"skipped_node_ids": ["node-1"]},
            )

            assert_error_reply(
                response, 404, "NOT_FOUND", f"Workbench session '{valid_session_id}' not found"
            )

    @pytest.mark.usefixtures("clean_sessions")
    def test_workbench_skip_update_returns_409_when_session_not_running(
        self, client: TestClient, valid_session_id: str
    ) -> None:
        """Test that skip update refuses a session that is no longer running."""
        from wavecore.api.services.workbench import _common as _wb_common

        _wb_common._workbench_sessions[valid_session_id] = {
            "session_id": valid_session_id,
            "status": "passed",
        }

        response = client.post(
            f"/workbench/{valid_session_id}/skip",
            json={"skipped_node_ids": ["node-1"]},
        )

        assert_error_reply(
            response,
            409,
            "CONFLICT",
            "Cannot update skipped blocks: session is 'passed', not running",
        )

    def test_workbench_skip_update_returns_400_for_invalid_uuid(self, client: TestClient) -> None:
        """Test that skip update returns 400 for invalid session_id UUID format."""
        response = client.post(
            "/workbench/not-a-valid-uuid/skip",
            json={"skipped_node_ids": []},
        )

        assert response.status_code == 400
        data = response.json()
        assert data["success"] is False
        assert data["error"]["code"] == "VALIDATION_ERROR"
        assert "Invalid UUID format for session_id" in data["error"]["message"]


_SESSION_ID = "6f1c8a52-3d4e-4b7a-9c0d-2e5f7a8b9c10"
_INTERNAL_TEXT = "engine detail /srv/wave/data/tests/run.yaml line 3"

# (method, path, body, the service function the route calls)
_WORKBENCH_CALLS = [
    ("GET", "/workbench/session", None, "get_session_for_user"),
    ("DELETE", "/workbench/session", None, "clear_session_for_user"),
    (
        "POST",
        "/workbench/run",
        {"test_id": _SESSION_ID, "environment_id": _SESSION_ID},
        "start_workbench_run",
    ),
    ("POST", f"/workbench/{_SESSION_ID}/skip", {"skipped_node_ids": []}, "update_skipped_nodes"),
    ("POST", f"/workbench/{_SESSION_ID}/stop", None, "stop_workbench_run"),
    ("GET", f"/workbench/{_SESSION_ID}/status", None, "get_workbench_status"),
    ("GET", f"/workbench/{_SESSION_ID}/variables", None, "get_session_variables"),
    (
        "PATCH",
        f"/workbench/{_SESSION_ID}/variables/count",
        {"type": "integer", "value": 1},
        "set_variable_override",
    ),
    ("PATCH", f"/workbench/{_SESSION_ID}/breakpoints", {"breakpoints": []}, "update_breakpoints"),
    ("PATCH", f"/workbench/{_SESSION_ID}/debug-options", {}, "update_debug_options"),
    ("POST", f"/workbench/{_SESSION_ID}/continue", None, "continue_session"),
    ("POST", f"/workbench/{_SESSION_ID}/skip-block", None, "skip_current_block"),
    ("POST", f"/workbench/{_SESSION_ID}/step-over", None, "step_over"),
    ("POST", f"/workbench/{_SESSION_ID}/step-into", None, "step_into"),
    ("POST", f"/workbench/{_SESSION_ID}/repeat-step", None, "repeat_step"),
]

# The session routes whose service refuses a session it does not hold.
_SESSION_CALLS = [
    call for call in _WORKBENCH_CALLS if _SESSION_ID in call[1] and "status" not in call[1]
]


@pytest.fixture
def clean_sessions() -> Generator[None, None, None]:
    from wavecore.api.services.workbench import _common as _wb_common

    _wb_common._clear_sessions_sync()
    yield
    _wb_common._clear_sessions_sync()


class TestWorkbenchUnexpectedFaults:
    """A fault inside the workbench service answers the generic 500, never its own text."""

    @pytest.fixture
    def client(self) -> TestClient:
        from wavecore.api.app import app

        return TestClient(app)

    @pytest.mark.parametrize("fault", [ValueError, LookupError, KeyError, RuntimeError])
    @pytest.mark.parametrize(("method", "path", "body", "service_function"), _WORKBENCH_CALLS)
    def test_a_service_fault_answers_the_generic_internal_error(
        self,
        client: TestClient,
        monkeypatch: pytest.MonkeyPatch,
        method: str,
        path: str,
        body: dict[str, Any] | None,
        service_function: str,
        fault: type[Exception],
    ) -> None:
        from wavecore.api.services.workbench import service as workbench_service

        def _fail(*_args: Any, **_kwargs: Any) -> Any:
            raise fault(_INTERNAL_TEXT)

        monkeypatch.setattr(workbench_service, service_function, _fail)

        response = client.request(method, path, json=body)

        assert_internal_error(response, _INTERNAL_TEXT)


@pytest.mark.usefixtures("clean_sessions")
class TestWorkbenchRefusalsThroughTheService:
    """The service's own refusals keep their status and message at every route."""

    @pytest.fixture
    def client(self) -> TestClient:
        from wavecore.api.app import app

        return TestClient(app)

    @pytest.mark.parametrize(("method", "path", "body", "_service_function"), _SESSION_CALLS)
    def test_an_unknown_session_answers_404(
        self,
        client: TestClient,
        method: str,
        path: str,
        body: dict[str, Any] | None,
        _service_function: str,
    ) -> None:
        response = client.request(method, path, json=body)

        assert_error_reply(
            response, 404, "NOT_FOUND", f"Workbench session '{_SESSION_ID}' not found"
        )

    def test_an_unknown_session_status_answers_404(self, client: TestClient) -> None:
        response = client.get(f"/workbench/{_SESSION_ID}/status")

        assert_error_reply(
            response, 404, "NOT_FOUND", f"Workbench session '{_SESSION_ID}' not found or expired"
        )

    def test_a_run_of_an_unknown_test_answers_404(self, client: TestClient) -> None:
        test_id = str(uuid.uuid4())

        response = client.post(
            "/workbench/run", json={"test_id": test_id, "environment_id": _SESSION_ID}
        )

        assert_error_reply(response, 404, "NOT_FOUND", f"Test with ID '{test_id}' not found")

    def test_a_repeat_with_no_paused_block_answers_404(self, client: TestClient) -> None:
        from wavecore.api.services.workbench import _common as _wb_common

        _wb_common._workbench_sessions[_SESSION_ID] = {
            "session_id": _SESSION_ID,
            "status": "paused",
            "paused_node_id": None,
        }

        response = client.post(f"/workbench/{_SESSION_ID}/repeat-step")

        assert_error_reply(response, 404, "NOT_FOUND", "Cannot repeat: no currently paused block")

    def test_variables_of_an_unknown_function_scope_answer_404(self, client: TestClient) -> None:
        from wavecore.api.services.workbench import _common as _wb_common

        _wb_common._workbench_sessions[_SESSION_ID] = {
            "session_id": _SESSION_ID,
            "status": "passed",
            "variables": {},
            "function_scopes": {},
        }

        response = client.get(f"/workbench/{_SESSION_ID}/variables?function_path=fn-9")

        assert_error_reply(
            response,
            404,
            "NOT_FOUND",
            f"Function scope 'fn-9' not found in workbench session '{_SESSION_ID}'",
        )
