"""Workflows and Test executions for the report tests (REQ-3.7.2.1)."""

import uuid
from typing import Any

from tests.api.reports.record_support import (
    TEST_EXEC_NAME,
    _store_execution,
    iso,
    log_entry,
    make_artifact_dir,
)
from wavecore.api.services.executions import _storage as exec_storage


def plugin_node(node_id: str, label: str | None) -> dict[str, Any]:
    data: dict[str, Any] = {"nodeType": "plugin"}
    if label is not None:
        data["label"] = label
    return {"id": node_id, "type": "workflowNode", "data": data}


def control_node(node_id: str, label: str, element_type: str, **values: Any) -> dict[str, Any]:
    """A control Block as the canvas stores it, its settings in config.values."""
    data = {
        "nodeType": "control",
        "elementType": element_type,
        "label": label,
        "config": {"values": values},
    }
    return {"id": node_id, "type": "workflowNode", "data": data}


def note_node(node_id: str) -> dict[str, Any]:
    return {"id": node_id, "type": "noteNode", "data": {"elementType": "note"}}


def wire(source: str, target: str, handle: str | None = None) -> dict[str, Any]:
    """A canvas edge; a Test's first wire leaves the virtual start-node."""
    parts = (source, handle, target)
    return {
        "id": "-".join(part for part in parts if part is not None),
        "source": source,
        "target": target,
        "sourceHandle": handle,
    }


def make_workflow_execution(
    workflow: dict[str, Any],
    block_states: dict[str, str] | None = None,
    logs: list[dict[str, Any]] | None = None,
    status: str = "passed",
) -> str:
    """Terminal test-type execution of any canvas workflow; returns its id."""
    execution_id = str(uuid.uuid4())
    test_id = str(uuid.uuid4())
    _store_execution(
        {
            "id": execution_id,
            "name": TEST_EXEC_NAME,
            "entity_type": "test",
            "entity_id": test_id,
            "environment_id": str(uuid.uuid4()),
            "triggered_by": "dev",
            "status": status,
            "started_at": iso(0.0),
            "ended_at": iso(1.0),
            "duration": 1,
            "run_id": execution_id,
            "workflow_snapshot": workflow,
        }
    )
    test_row = {"id": test_id, "name": TEST_EXEC_NAME, "run_id": execution_id}
    exec_storage._save_composition(
        execution_id, {"suites": [{"id": None, "name": "", "tests": [test_row]}]}
    )
    exec_storage._append_status(
        execution_id,
        {"run_id": execution_id, "status": status, "ended_at": iso(1.0), "duration": 1.0},
    )
    for entry in logs or []:
        exec_storage._append_log(execution_id, execution_id, entry)
    exec_storage._save_snapshot(
        execution_id,
        execution_id,
        {
            "run_id": execution_id,
            "test_id": test_id,
            "status": status,
            "block_states": block_states or {},
            "variables": {},
            "workflow": workflow,
        },
    )
    return execution_id


def make_test_workflow() -> dict[str, Any]:
    """Canvas with a While body (nested path), a never-reached node, a
    label-less node, and a non-workflow start node."""
    return {
        "nodes": [
            {"id": "node-start", "type": "input", "data": {}},
            plugin_node("node-init", "Init_Session"),
            plugin_node("node-loop", "Poll_Sync_Status"),
            plugin_node("node-fetch", "Fetch_Status"),
            plugin_node("node-final", "Log_Summary"),
            plugin_node("node-unrun", "Cleanup_Tmp"),
            plugin_node("node-bare", None),
        ],
        "edges": [
            {"id": "e0", "source": "node-start", "target": "node-init", "sourceHandle": None},
            {"id": "e1", "source": "node-init", "target": "node-loop", "sourceHandle": None},
            {"id": "e2", "source": "node-loop", "target": "node-fetch", "sourceHandle": "body"},
            {"id": "e3", "source": "node-loop", "target": "node-final", "sourceHandle": "then"},
            {"id": "e4", "source": "node-final", "target": "node-unrun", "sourceHandle": None},
            {"id": "e5", "source": "node-unrun", "target": "node-bare", "sourceHandle": None},
        ],
    }


def make_function_workflow() -> dict[str, Any]:
    """Canvas whose nodes array order differs from edge order and whose
    Function node carries a local definition body."""
    function_data: dict[str, Any] = {
        "nodeType": "function",
        "label": "Sync_Function",
        "functionLifecycle": "local",
        "localDefinition": {
            "name": "Sync_Function",
            "inputs": [],
            "outputs": [],
            "workflow": {
                "nodes": [
                    {"id": "start-node", "type": "startNode", "data": {}},
                    plugin_node("inner-log", "Fn_Log"),
                ],
                "edges": [
                    {
                        "id": "be1",
                        "source": "start-node",
                        "target": "inner-log",
                        "sourceHandle": None,
                    }
                ],
            },
        },
    }
    return {
        "nodes": [
            {"id": "node-start", "type": "input", "data": {}},
            plugin_node("node-after", "Log_After"),
            {"id": "node-fn", "type": "workflowNode", "data": function_data},
            plugin_node("node-before", "Log_Before"),
        ],
        "edges": [
            {"id": "e0", "source": "node-start", "target": "node-before", "sourceHandle": None},
            {"id": "e1", "source": "node-before", "target": "node-fn", "sourceHandle": None},
            {"id": "e2", "source": "node-fn", "target": "node-after", "sourceHandle": None},
        ],
    }


def make_function_test_execution(status: str = "passed") -> dict[str, Any]:
    """Terminal test-type execution over make_function_workflow with logs
    from the Function entry/result shim and the function-body block."""
    execution_id = str(uuid.uuid4())
    test_id = str(uuid.uuid4())
    workflow = make_function_workflow()
    execution: dict[str, Any] = {
        "id": execution_id,
        "name": "Function Order Test",
        "entity_type": "test",
        "entity_id": test_id,
        "environment_id": str(uuid.uuid4()),
        "triggered_by": "dev",
        "status": status,
        "started_at": iso(0.0),
        "ended_at": iso(2.0),
        "duration": 2,
        "run_id": execution_id,
        "artifact_dir": make_artifact_dir(execution_id),
        "workflow_snapshot": workflow,
    }
    _store_execution(execution)
    exec_storage._save_composition(
        execution_id,
        {
            "suites": [
                {
                    "id": None,
                    "name": "",
                    "tests": [
                        {"id": test_id, "name": "Function Order Test", "run_id": execution_id}
                    ],
                }
            ]
        },
    )
    exec_storage._append_status(
        execution_id,
        {"run_id": execution_id, "status": status, "ended_at": iso(2.0), "duration": 2.0},
    )
    for entry in [
        log_entry(
            "INFO", "Before the function", "Log : Log_Before", block_id="node-before", at=0.1
        ),
        log_entry(
            "INFO", "Entering Function 'Sync_Function'", "FUNCTION", block_id="node-fn", at=0.5
        ),
        log_entry("INFO", "Inside function", "Log : Fn_Log", block_id="inner-log", at=0.8),
        log_entry(
            "INFO",
            "Function 'Sync_Function' completed with status passed",
            "FUNCTION",
            block_id="node-fn",
            at=1.2,
        ),
        log_entry("INFO", "After the function", "Log : Log_After", block_id="node-after", at=1.5),
    ]:
        exec_storage._append_log(execution_id, execution_id, entry)
    exec_storage._save_snapshot(
        execution_id,
        execution_id,
        {
            "run_id": execution_id,
            "test_id": test_id,
            "status": status,
            "block_states": {
                "node-before": "passed",
                "node-fn": "passed",
                "inner-log": "passed",
                "node-after": "passed",
            },
            "variables": {},
            "workflow": workflow,
        },
    )
    return {"execution_id": execution_id, "test_id": test_id}


def make_test_execution(
    status: str = "passed",
    *,
    with_artifact_dir: bool = True,
    with_run_id: bool = True,
    profile_id: str | None = None,
    entity_version: str | None = None,
) -> dict[str, Any]:
    """Terminal test-type execution: no runs.yaml, no logs.yaml (workbench
    path), per-run log file keyed by the cover-sheet run_id."""
    execution_id = str(uuid.uuid4())
    test_id = str(uuid.uuid4())
    environment_id = str(uuid.uuid4())
    workflow = make_test_workflow()

    execution: dict[str, Any] = {
        "id": execution_id,
        "name": TEST_EXEC_NAME,
        "entity_type": "test",
        "entity_id": test_id,
        "environment_id": environment_id,
        "triggered_by": "dev",
        "status": status,
        "started_at": iso(0.0),
        "ended_at": iso(4.0),
        "duration": 4,
        "workflow_snapshot": workflow,
    }
    if with_run_id:
        execution["run_id"] = execution_id
    if profile_id is not None:
        execution["profile_id"] = profile_id
    if entity_version is not None:
        execution["entity_version"] = entity_version
    if with_artifact_dir:
        execution["artifact_dir"] = make_artifact_dir(execution_id)
    _store_execution(execution)

    exec_storage._save_composition(
        execution_id,
        {
            "suites": [
                {
                    "id": None,
                    "name": "",
                    "tests": [{"id": test_id, "name": TEST_EXEC_NAME, "run_id": execution_id}],
                }
            ]
        },
    )
    exec_storage._append_status(
        execution_id,
        {"run_id": execution_id, "status": status, "ended_at": iso(4.0), "duration": 4.0},
    )
    for entry in [
        log_entry("INFO", f"Test '{TEST_EXEC_NAME}' execution started (5 blocks)", at=0.0),
        log_entry(
            "INFO", "Set 2 variables", "VarSet : Init_Session", block_id="node-init", at=0.01
        ),
        log_entry(
            "DEBUG",
            "Iteration 1: sync status pending",
            "While : Poll_Sync_Status",
            block_id="node-loop",
            at=0.1,
        ),
        log_entry(
            "DEBUG",
            "Fetched status: pending",
            "Http : Fetch_Status",
            block_id="node-fetch",
            at=0.4,
        ),
        log_entry(
            "DEBUG",
            "Iteration 2: sync status complete",
            "While : Poll_Sync_Status",
            block_id="node-loop",
            at=1.4,
        ),
        log_entry(
            "INFO",
            "Fetched status: complete",
            "Http : Fetch_Status",
            block_id="node-fetch",
            at=2.9,
        ),
        log_entry(
            "INFO", "Inventory sync validated", "Log : Log_Summary", block_id="node-final", at=3.4
        ),
    ]:
        exec_storage._append_log(execution_id, execution_id, entry)
    exec_storage._save_snapshot(
        execution_id,
        execution_id,
        {
            "run_id": execution_id,
            "test_id": test_id,
            "status": status,
            "block_states": {
                "node-init": "passed",
                "node-loop": "passed",
                "node-fetch": "passed",
                "node-final": "passed",
                "node-bare": "skipped",
            },
            "variables": {"region": "us-west", "api_token": "secret-token-value"},
            "workflow": workflow,
        },
    )
    return {
        "execution_id": execution_id,
        "test_id": test_id,
        "environment_id": environment_id,
        "artifact_dir": execution.get("artifact_dir"),
        "workflow": workflow,
    }
