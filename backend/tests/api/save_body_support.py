"""Test and Function bodies the save checks read, and the findings a refused save answers."""

import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

from fastapi.testclient import TestClient

Json = dict[str, Any]
Finding = tuple[str, str]

START = "start-node"


@contextmanager
def started_app() -> Iterator[TestClient]:
    """A client over the real app after its startup, which registers every Block."""
    from wavecore.api.app import app
    from wavecore.api.services.workbench import _common as workbench_common

    workbench_common._clear_sessions_sync()
    with TestClient(app) as client:
        yield client
    workbench_common._clear_sessions_sync()


def token() -> str:
    """A short text that keeps a name apart from every other one."""
    return uuid.uuid4().hex[:8]


def block(
    node_id: str,
    element_type: str,
    values: Json,
    *,
    label: str | None = None,
    node_type: str = "control",
    **data: Any,
) -> Json:
    """One workflow node of a stored Test or Function."""
    return {
        "id": node_id,
        "type": "workflowNode",
        "position": {"x": 300, "y": 160},
        "data": {
            "label": label if label is not None else node_id,
            "elementType": element_type,
            "nodeType": node_type,
            "version": "1.0.0",
            "expressionFields": [],
            "templateFields": [],
            "config": {"values": values, "outputBindings": {}, "profileBindings": []},
            **data,
        },
    }


def log_block(node_id: str, message: str, **data: Any) -> Json:
    """A Log Block whose message is an expression."""
    fields: Json = {"expressionFields": ["message"], **data}
    return block(
        node_id, "log", {"message": message, "level": "INFO"}, node_type="plugin", **fields
    )


def start_edge(target: str) -> Json:
    return {"id": f"e-start-{target}", "source": START, "target": target}


def make_test(
    name: str, nodes: list[Json], variables: Json | None = None, edges: list[Json] | None = None
) -> Json:
    """A Test body whose first node is wired from Start; `edges` wire the rest."""
    wired = [start_edge(nodes[0]["id"])] if nodes else []
    return {
        "name": f"{name}-{token()}",
        "version": "1.0.0",
        "description": "Save probe",
        "workflow": {"nodes": nodes, "edges": wired + (edges or [])},
        "variables": variables or {},
        "metadata": {},
    }


def function_body(name: str, **declarations: Any) -> Json:
    """A Function body for POST /functions with the given declarations and an empty flow."""
    return {
        "name": f"{name}-{token()}",
        "description": "Save probe",
        "tags": [],
        "inputs": [],
        "outputs": [],
        "variables": [],
        "dependencies": {"functions": [], "plugins": []},
        "workflow": {"nodes": [], "edges": []},
        "version": "1.0.0",
        "changelog": "Initial release",
        "details": "",
        **declarations,
    }


def local_function_block(node_id: str, label: str, **body: Any) -> Json:
    """A Local Function Block with the given flow and declarations."""
    return {
        "id": node_id,
        "type": "workflowNode",
        "position": {"x": 300, "y": 200},
        "data": {
            "label": label,
            "elementType": "function",
            "nodeType": "function",
            "functionLifecycle": "local",
            "category": "function",
            "version": "1.0.0",
            "expressionFields": [],
            "templateFields": [],
            "config": {"values": {}, "outputBindings": {}, "profileBindings": []},
            "localDefinition": {
                "workflow": {"nodes": body.get("nodes", []), "edges": body.get("edges", [])},
                "inputs": body.get("inputs", []),
                "outputs": body.get("outputs", []),
                "variables": body.get("variables", []),
                "name": label,
            },
        },
    }


def findings(entries: Any) -> list[Finding]:
    """The code and message of each entry of a findings list."""
    return [(str(entry.get("code")), str(entry.get("message"))) for entry in entries or []]


def refused_findings(response: Any) -> list[Finding]:
    """The findings of a refused save: `error.details`, or its `errors` when it is an object."""
    details = response.json().get("error", {}).get("details")
    if isinstance(details, dict):
        details = details.get("errors", [])
    return findings(details if isinstance(details, list) else [])


def stored_names(client: TestClient, route: str) -> list[str]:
    """The names of every stored entity a list route gives."""
    response = client.get(f"{route}?per_page=100")
    assert response.status_code == 200, response.text
    return [entry["name"] for entry in response.json()["data"]]
