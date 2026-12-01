"""Suite and Regression executions for the report tests (REQ-3.7.2.1)."""

import uuid
from typing import Any

from tests.api.reports.record_support import (
    REGRESSION_EXEC_NAME,
    SUITE_EXEC_NAME,
    _store_execution,
    iso,
    log_entry,
    make_artifact_dir,
)
from tests.api.reports.workflow_support import plugin_node
from wavecore.api.services.executions import _storage as exec_storage


def make_suite_execution(status: str = "failed") -> dict[str, Any]:
    """Terminal suite execution: 5 composition tests, 3 dispatched (passed,
    passed, failed), 1 skipped, 1 excluded; scope banners in logs.yaml."""
    execution_id = str(uuid.uuid4())
    suite_id = str(uuid.uuid4())
    environment_id = str(uuid.uuid4())
    test_names = [
        "Auth Token Refresh",
        "Order Pipeline Smoke",
        "Inventory Sync Validation",
        "Quota Enforcement Sweep",
        "Audit Trail Integrity",
    ]
    test_ids = [str(uuid.uuid4()) for _ in test_names]
    run_ids = [str(uuid.uuid4()) for _ in test_names]

    execution: dict[str, Any] = {
        "id": execution_id,
        "name": SUITE_EXEC_NAME,
        "entity_type": "suite",
        "entity_id": suite_id,
        "environment_id": environment_id,
        "triggered_by": "dev",
        "status": status,
        "started_at": iso(0.0),
        "ended_at": iso(21.0),
        "duration": 21,
        "artifact_dir": make_artifact_dir(execution_id),
    }
    _store_execution(execution)

    exec_storage._save_composition(
        execution_id,
        {
            "suites": [
                {
                    "id": suite_id,
                    "name": SUITE_EXEC_NAME,
                    "tests": [
                        {"id": tid, "name": name, "run_id": rid}
                        for tid, name, rid in zip(test_ids, test_names, run_ids, strict=True)
                    ],
                }
            ]
        },
    )

    for index in range(3):
        exec_storage._append_run(
            execution_id,
            {"run_id": run_ids[index], "test_id": test_ids[index], "suite_id": suite_id},
        )

    transitions: list[dict[str, Any]] = [
        {"run_id": run_ids[0], "status": "running", "started_at": iso(0.01)},
        {"run_id": run_ids[0], "status": "passed", "ended_at": iso(4.21), "duration": 4.2},
        {"run_id": run_ids[1], "status": "running", "started_at": iso(4.3)},
        {"run_id": run_ids[1], "status": "passed", "ended_at": iso(10.4), "duration": 6.1},
        {"run_id": run_ids[2], "status": "running", "started_at": iso(10.5)},
        {"run_id": run_ids[2], "status": "failed", "ended_at": iso(14.9), "duration": 4.4},
        {"run_id": run_ids[3], "status": "skipped", "ended_at": iso(15.0), "duration": 0.0},
        {"run_id": run_ids[4], "status": "excluded", "duration": 0},
    ]
    for transition in transitions:
        exec_storage._append_status(execution_id, transition)

    exec_storage._append_chronology(
        execution_id,
        {
            "type": "suite",
            **log_entry(
                "INFO",
                f"Suite '{SUITE_EXEC_NAME}' execution started",
                variant="suite-banner",
                at=0.0,
            ),
        },
    )
    for run_id in run_ids[:3]:
        exec_storage._append_chronology(execution_id, {"type": "test", "run_id": run_id})
    exec_storage._append_chronology(
        execution_id,
        {
            "type": "suite",
            **log_entry(
                "INFO",
                f"Suite '{SUITE_EXEC_NAME}' finished with status: {status}",
                variant="suite-banner",
                at=21.0,
            ),
        },
    )

    run_logs: dict[str, list[dict[str, Any]]] = {
        run_ids[0]: [
            log_entry(
                "INFO",
                "Connection pool initialized with 8 workers",
                "Log : Init",
                block_id="node-init",
                at=0.1,
            ),
            log_entry(
                "DEBUG",
                "POST /oauth/token returned 200 (118ms)",
                "Http : Refresh_Token",
                block_id="node-http",
                at=0.5,
            ),
        ],
        run_ids[1]: [
            log_entry(
                "WARN",
                "Retrying request after transient timeout (attempt 2/3)",
                "Http : Submit_Order",
                block_id="node-submit",
                at=5.0,
            ),
        ],
        run_ids[2]: [
            log_entry(
                "DEBUG",
                "Executing 'SELECT count(*) FROM stock_levels'",
                "Sql : Fetch_Current_Stock",
                block_id="node-sql",
                at=11.0,
            ),
            log_entry(
                "ERROR",
                "Downstream validation rejected payload: expected 412 rows, got 409",
                "Assert : Validate_Stock_Levels",
                block_id="node-validate",
                at=14.5,
            ),
            log_entry(
                "FATAL",
                "Reconciliation aborted: settlement total mismatch exceeds tolerance",
                "Assert : Reconcile_Totals",
                block_id="node-reconcile",
                at=14.8,
            ),
        ],
    }
    for run_id, entries in run_logs.items():
        for entry in entries:
            exec_storage._append_log(execution_id, run_id, entry)

    exec_storage._save_snapshot(
        execution_id,
        run_ids[0],
        {
            "run_id": run_ids[0],
            "test_id": test_ids[0],
            "status": "passed",
            "block_states": {"node-init": "passed", "node-http": "passed"},
            "variables": {"username": "alice", "db_password": "hunter2"},
        },
    )
    exec_storage._save_snapshot(
        execution_id,
        run_ids[2],
        {
            "run_id": run_ids[2],
            "test_id": test_ids[2],
            "status": "failed",
            "block_states": {"node-sql": "passed", "node-validate": "failed"},
            "variables": {},
            "workflow": {
                "nodes": [
                    plugin_node("node-sql", "Fetch_Current_Stock"),
                    plugin_node("node-validate", "Validate_Stock_Levels"),
                    plugin_node("node-reconcile", "Reconcile_Totals"),
                ],
                "edges": [],
            },
        },
    )
    return {
        "execution_id": execution_id,
        "suite_id": suite_id,
        "environment_id": environment_id,
        "artifact_dir": execution["artifact_dir"],
        "test_ids": test_ids,
        "test_names": test_names,
        "run_ids": run_ids,
    }


def make_regression_execution(status: str = "stopped") -> dict[str, Any]:
    """Terminal regression execution: two suites (2 + 1 dispatched runs),
    regression/suite banners, and one FATAL suite-scope banner."""
    execution_id = str(uuid.uuid4())
    regression_id = str(uuid.uuid4())
    environment_id = str(uuid.uuid4())
    suite_ids = [str(uuid.uuid4()), str(uuid.uuid4())]
    suite_names = ["Nightly API Suite", "Platform Health Suite"]
    test_names = ["Auth Token Refresh", "Order Pipeline Smoke", "Cluster Failover Recovery"]
    test_ids = [str(uuid.uuid4()) for _ in test_names]
    run_ids = [str(uuid.uuid4()) for _ in test_names]
    run_suite_index = [0, 0, 1]

    execution: dict[str, Any] = {
        "id": execution_id,
        "name": REGRESSION_EXEC_NAME,
        "entity_type": "regression",
        "entity_id": regression_id,
        "environment_id": environment_id,
        "triggered_by": "dev",
        "status": status,
        "started_at": iso(0.0),
        "ended_at": iso(23.0),
        "duration": 23,
        "artifact_dir": make_artifact_dir(execution_id),
    }
    _store_execution(execution)

    exec_storage._save_composition(
        execution_id,
        {
            "suites": [
                {
                    "id": suite_ids[0],
                    "name": suite_names[0],
                    "tests": [
                        {"id": test_ids[0], "name": test_names[0], "run_id": run_ids[0]},
                        {"id": test_ids[1], "name": test_names[1], "run_id": run_ids[1]},
                    ],
                },
                {
                    "id": suite_ids[1],
                    "name": suite_names[1],
                    "tests": [{"id": test_ids[2], "name": test_names[2], "run_id": run_ids[2]}],
                },
            ]
        },
    )

    for index, run_id in enumerate(run_ids):
        exec_storage._append_run(
            execution_id,
            {
                "run_id": run_id,
                "test_id": test_ids[index],
                "suite_id": suite_ids[run_suite_index[index]],
            },
        )

    transitions: list[dict[str, Any]] = [
        {"run_id": run_ids[0], "status": "running", "started_at": iso(0.1)},
        {"run_id": run_ids[0], "status": "passed", "ended_at": iso(4.3), "duration": 4.2},
        {"run_id": run_ids[1], "status": "running", "started_at": iso(4.4)},
        {"run_id": run_ids[1], "status": "passed", "ended_at": iso(10.5), "duration": 6.1},
        {"run_id": run_ids[2], "status": "running", "started_at": iso(11.2)},
        {"run_id": run_ids[2], "status": "passed", "ended_at": iso(22.5), "duration": 11.3},
    ]
    for transition in transitions:
        exec_storage._append_status(execution_id, transition)

    exec_storage._append_chronology(
        execution_id,
        {
            "type": "regression",
            **log_entry(
                "INFO",
                f"Regression '{REGRESSION_EXEC_NAME}' execution started",
                variant="regression-banner",
                at=0.0,
            ),
        },
    )
    exec_storage._append_chronology(
        execution_id,
        {
            "type": "suite",
            "suite_id": suite_ids[0],
            **log_entry(
                "INFO",
                f"Suite '{suite_names[0]}' execution started",
                variant="suite-banner",
                at=0.05,
            ),
        },
    )
    exec_storage._append_chronology(execution_id, {"type": "test", "run_id": run_ids[0]})
    exec_storage._append_chronology(execution_id, {"type": "test", "run_id": run_ids[1]})
    exec_storage._append_chronology(
        execution_id,
        {
            "type": "suite",
            "suite_id": suite_ids[1],
            **log_entry(
                "INFO",
                f"Suite '{suite_names[1]}' execution started",
                variant="suite-banner",
                at=11.0,
            ),
        },
    )
    exec_storage._append_chronology(execution_id, {"type": "test", "run_id": run_ids[2]})
    exec_storage._append_chronology(
        execution_id,
        {
            "type": "suite",
            "suite_id": suite_ids[1],
            **log_entry(
                "FATAL",
                f"Suite '{suite_names[1]}' canceled by backend shutdown",
                variant="suite-banner",
                at=22.9,
            ),
        },
    )
    exec_storage._append_chronology(
        execution_id,
        {
            "type": "regression",
            **log_entry(
                "FATAL",
                f"Regression '{REGRESSION_EXEC_NAME}' canceled by backend shutdown",
                variant="regression-banner",
                at=23.0,
            ),
        },
    )

    for index, run_id in enumerate(run_ids):
        exec_storage._append_log(
            execution_id,
            run_id,
            log_entry(
                "INFO",
                f"Test '{test_names[index]}' completed",
                block_id=None,
                at=1.0 + index,
            ),
        )

    return {
        "execution_id": execution_id,
        "regression_id": regression_id,
        "environment_id": environment_id,
        "artifact_dir": execution["artifact_dir"],
        "suite_ids": suite_ids,
        "suite_names": suite_names,
        "test_ids": test_ids,
        "test_names": test_names,
        "run_ids": run_ids,
    }
