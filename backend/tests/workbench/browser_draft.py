"""The draft a Workbench tab holds and sends, in the browser's form, and what it saves of it.

In that form a Test's variables are a list with an id each, and a variable or a Function's own
local says ``isSecret`` where the stored form says ``secret``.
"""

import copy
from typing import Any

from tests.api.services.workbench.parallel_harness import (
    edge,
    function_node,
    local_definition,
    log_node,
    make_node,
)

MASK = "********"

Draft = dict[str, Any]


def browser_variable(
    name: str, value: Any, *, secret: bool = False, var_id: str | None = None, **extra: Any
) -> dict[str, Any]:
    """One variable as the browser holds it."""
    entry = {"id": var_id or f"var-{name}", "name": name, "type": "string", "value": value, **extra}
    if secret:
        entry["isSecret"] = True
    return entry


def ssh_block(password: str) -> dict[str, Any]:
    """A Block with a credential field."""
    return make_node(
        "open-ssh",
        element_type="ssh-session-open",
        node_type="plugin",
        config_values={"host": "node-1", "username": "wave", "password": password},
        name="Open SSH",
    )


def setter_block(node_id: str, name: str, value: str) -> dict[str, Any]:
    """A Variable Setter whose one row is marked secret."""
    node = make_node(
        node_id,
        element_type="variable-setter",
        config_values={"variables": {name: value}},
        name=node_id,
    )
    node["data"]["config"]["secretFields"] = [f"variables.{name}"]
    return node


def vault_block(
    node_id: str = "vault",
    *,
    pin: str,
    code: str,
    given: str,
    body: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """A Function Block with a secret local, a secret output default and a secret input."""
    nodes = placed(body or [log_node(f"{node_id}-log", "Shown")])
    definition = local_definition(node_id, nodes, [edge("start-node", nodes[0]["id"])])
    definition["variables"] = [browser_variable("pin", pin, secret=True, var_id=f"{node_id}-pin")]
    definition["inputs"] = [{"name": "given", "type": "string", "required": True, "secret": True}]
    definition["outputs"] = [{"name": "code", "type": "string", "secret": True, "default": code}]
    node = function_node(node_id, definition)
    node["data"]["config"]["values"] = {"given": given}
    return node


def placed(nodes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The Blocks with a place on the canvas, as every Block of a draft has."""
    for index, node in enumerate(nodes):
        node["position"] = {"x": 0, "y": index * 120}
    return nodes


def in_a_row(nodes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The lines that run the Blocks one after the other."""
    ids = ["start-node", *(node["id"] for node in nodes)]
    return [
        {**edge(source, target), "id": f"{source}-{target}"}
        for source, target in zip(ids, ids[1:], strict=False)
    ]


def draft(
    variables: list[dict[str, Any]],
    nodes: list[dict[str, Any]] | None = None,
    *,
    test_id: str | None = None,
    dirty: bool = True,
) -> Draft:
    """The frame a holding tab sends of what it shows."""
    nodes = placed(nodes if nodes is not None else [log_node("log", "Log")])
    return {
        "nodes": nodes,
        "edges": in_a_row(nodes),
        "variables": variables,
        "test_id": test_id,
        "test_name": None,
        "dirty": dirty,
    }


def held(frame: Draft) -> Draft:
    """What a tab holds once it received the frame: its own copy, to edit and send again."""
    return {
        **draft([], [], test_id=frame["test_id"]),
        "nodes": copy.deepcopy(frame["nodes"]),
        "edges": copy.deepcopy(frame["edges"]),
        "variables": copy.deepcopy(frame["variables"]),
    }


def _stored_entry(variable: dict[str, Any]) -> dict[str, Any]:
    entry = {
        key: variable[key]
        for key in ("type", "value", "isExpression", "isTemplate", "elementTypes")
        if key in variable
    }
    if variable.get("isSecret"):
        entry["secret"] = True
    return entry


def _stored_nodes(nodes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    stored = copy.deepcopy(nodes)
    for node in stored:
        for place in ("localDefinition", "draft"):
            body = node["data"].get(place)
            if not isinstance(body, dict):
                continue
            body["variables"] = [
                {"name": variable["name"], **_stored_entry(variable)}
                for variable in body.get("variables") or []
            ]
            body["workflow"]["nodes"] = _stored_nodes(body["workflow"]["nodes"])
    return stored


def sent_body(tab: Draft) -> dict[str, Any]:
    """The ``workflow`` and ``variables`` a Save or a Run of the draft sends."""
    return {
        "workflow": {"nodes": _stored_nodes(tab["nodes"]), "edges": copy.deepcopy(tab["edges"])},
        "variables": {entry["name"]: _stored_entry(entry) for entry in tab["variables"]},
    }


def _browser_entry(name: str, stored: dict[str, Any], var_id: str) -> dict[str, Any]:
    entry = {key: value for key, value in stored.items() if key not in ("secret", "masked")}
    entry.update(id=var_id, name=name)
    if stored.get("secret"):
        entry["isSecret"] = True
    return entry


def _browser_nodes(nodes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    held_nodes = copy.deepcopy(nodes)
    for node in held_nodes:
        for place in ("localDefinition", "draft"):
            body = node["data"].get(place)
            if not isinstance(body, dict):
                continue
            body["variables"] = [
                _browser_entry(entry["name"], entry, f"{node['id']}-{entry['name']}")
                for entry in body.get("variables") or []
            ]
            body["workflow"]["nodes"] = _browser_nodes(body["workflow"]["nodes"])
    return held_nodes


def in_browser_form(frame: Draft) -> Draft:
    """An assistant's frame, in the stored form, as the tab that received it holds and sends it."""
    return {
        **frame,
        "nodes": _browser_nodes(frame["nodes"]),
        "variables": [
            _browser_entry(name, entry, f"var-{name}") for name, entry in frame["variables"].items()
        ],
    }


def variable_of(frame: Draft, name: str) -> dict[str, Any]:
    """The one variable of the draft with this name."""
    [entry] = [entry for entry in frame["variables"] if entry["name"] == name]
    return entry
