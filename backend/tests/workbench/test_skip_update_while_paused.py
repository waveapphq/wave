"""Skip changes while a Debug run is paused (REQ-3.2.2.3)."""

import uuid
from typing import Any

import pytest
from fastapi.testclient import TestClient

from wavecore.api.exceptions import ConflictException
from wavecore.api.services.workbench import _common as wb_common
from wavecore.api.services.workbench import service as workbench_service


def _seed_session(status: str) -> tuple[str, dict[str, Any]]:
    session_id = str(uuid.uuid4())
    session: dict[str, Any] = {
        "session_id": session_id,
        "status": status,
        "paused_node_id": "block-a" if status == "paused" else None,
        "skipped_node_ids": [],
    }
    wb_common._workbench_sessions[session_id] = session
    return session_id, session


class TestSkipUpdateWhilePaused:
    def test_paused_session_takes_the_skip_list(self) -> None:
        session_id, session = _seed_session("paused")

        result = workbench_service.update_skipped_nodes(session_id, ["block-b"])

        assert result == {"session_id": session_id, "skipped_node_ids": ["block-b"]}
        assert session["skipped_node_ids"] == ["block-b"]
        assert session["status"] == "paused"

    def test_route_accepts_a_skip_while_paused(self) -> None:
        from wavecore.api.app import app

        session_id, session = _seed_session("paused")

        response = TestClient(app).post(
            f"/workbench/{session_id}/skip", json={"skipped_node_ids": ["block-b"]}
        )

        assert response.status_code == 200
        assert response.json()["data"] == {
            "session_id": session_id,
            "skipped_node_ids": ["block-b"],
        }
        assert session["skipped_node_ids"] == ["block-b"]

    def test_running_session_still_takes_the_skip_list(self) -> None:
        session_id, session = _seed_session("running")

        workbench_service.update_skipped_nodes(session_id, ["block-b"])

        assert session["skipped_node_ids"] == ["block-b"]

    @pytest.mark.parametrize("status", ["idle", "passed", "failed", "stopped"])
    def test_ended_session_still_refuses(self, status: str) -> None:
        session_id, session = _seed_session(status)

        with pytest.raises(
            ConflictException,
            match=rf"^Cannot update skipped blocks: session is '{status}', not running$",
        ):
            workbench_service.update_skipped_nodes(session_id, ["block-b"])

        assert session["skipped_node_ids"] == []
