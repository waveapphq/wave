"""Tests the MCP tools read, made through the service or written raw to disk."""

import uuid
from typing import Any

import yaml

from tests import cache_support


def make_log_workflow() -> dict[str, Any]:
    """Minimal valid canvas: start-node edge into one Log plugin node."""
    return {
        "nodes": [
            {
                "id": "node-log-1",
                "type": "workflowNode",
                "position": {"x": 100, "y": 100},
                "data": {
                    "label": "Say Hello",
                    "elementType": "log",
                    "nodeType": "plugin",
                    "version": "1.0.0",
                    "config": {"values": {"message": "hello from mcp"}},
                },
            }
        ],
        "edges": [{"id": "edge-start-node-log-1", "source": "start-node", "target": "node-log-1"}],
    }


def create_test_entity(
    name: str,
    *,
    description: str = "",
    variables: dict[str, Any] | None = None,
    tags: list[str] | None = None,
) -> dict[str, Any]:
    from wavecore.api.services.tests import service as test_service

    payload: dict[str, Any] = {
        "name": name,
        "description": description,
        "workflow": make_log_workflow(),
    }
    if variables is not None:
        payload["variables"] = variables
    if tags is not None:
        payload["metadata"] = {"tags": tags}
    return test_service.create_test(payload)


def write_raw_test(name: str) -> str:
    """Write a test.yaml directly to disk, bypassing the create-time name gate."""
    from wavecore.api.services.storage_paths import get_tests_storage_path

    test_id = str(uuid.uuid4())
    test_dir = get_tests_storage_path() / test_id
    test_dir.mkdir(parents=True, exist_ok=True)
    (test_dir / "test.yaml").write_text(
        yaml.dump(
            {
                "id": test_id,
                "name": name,
                "version": "1.0.0",
                "description": "",
                "workflow": make_log_workflow(),
                "variables": {},
                "metadata": {},
                "created_at": "2026-01-01T00:00:00+00:00",
                "updated_at": "2026-01-01T00:00:00+00:00",
            }
        )
    )
    cache_support.clear_test_cache()
    return test_id
