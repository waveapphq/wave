"""A stored Test run over HTTP, the way a Workbench tab runs what it holds."""

import asyncio
import uuid
from collections.abc import AsyncGenerator
from typing import Any

import httpx
import pytest

from wavecore.api.app import app
from wavecore.api.services.environments.service import LOCAL_ENVIRONMENT_ID
from wavecore.api.services.tests import service as test_service
from wavecore.api.services.workbench import _common as wb_common


def stored_test(
    nodes: list[dict[str, Any]],
    edges: list[dict[str, Any]],
    variables: dict[str, Any] | None = None,
) -> str:
    """Save a Test with a name of its own and answer its id."""
    created = test_service.create_test(
        {
            "name": f"Stored {uuid.uuid4().hex}",
            "workflow": {"nodes": nodes, "edges": edges},
            "variables": variables or {},
        }
    )
    return str(created["id"])


@pytest.fixture
async def tab() -> AsyncGenerator[httpx.AsyncClient, None]:
    """An HTTP client of the app on the test's own event loop."""
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://wave") as client:
        yield client


async def run_over_http(client: httpx.AsyncClient, test_id: str, **request: Any) -> dict[str, Any]:
    """Run the Test, wait for its end and answer the session it left."""
    response = await client.post(
        "/workbench/run",
        json={"test_id": test_id, "environment_id": LOCAL_ENVIRONMENT_ID, **request},
    )
    assert response.status_code == 200, response.json()
    session_id = response.json()["data"]["session_id"]
    await asyncio.wait_for(asyncio.shield(wb_common._active_tasks[session_id]), 40)
    return wb_common._workbench_sessions[session_id]
