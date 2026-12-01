"""Terminal execution records in the on-disk layout production writes (REQ-3.7.2.1)."""

import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from wavecore.api.services.executions import _storage as exec_storage
from wavecore.api.services.storage_paths import get_artifacts_storage_path

ARTIFACT_DIR_STAMP = "20260610-110000"

TEST_EXEC_NAME = "Inventory Sync Validation"
SUITE_EXEC_NAME = "Nightly API Suite"
REGRESSION_EXEC_NAME = "Quarterly Regression"

_BASE_TIME = datetime(2026, 6, 10, 11, 6, 52, tzinfo=UTC)


def ts(offset_seconds: float) -> str:
    """Z-suffixed log timestamp at a fixed instant plus ``offset_seconds``."""
    moment = _BASE_TIME + timedelta(seconds=offset_seconds)
    return moment.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def iso(offset_seconds: float) -> str:
    """Cover-sheet style (+00:00) timestamp at the same fixed instant."""
    return (_BASE_TIME + timedelta(seconds=offset_seconds)).isoformat()


def log_entry(
    level: str,
    message: str,
    source: str = "SYSTEM",
    *,
    block_id: str | None = None,
    variant: str | None = None,
    at: float = 0.0,
) -> dict[str, Any]:
    entry: dict[str, Any] = {
        "id": str(uuid.uuid4()),
        "timestamp": ts(at),
        "level": level,
        "message": message,
        "source": source,
        "blockId": block_id,
    }
    if variant is not None:
        entry["variant"] = variant
    return entry


def make_artifact_dir(execution_id: str) -> str:
    dir_name = f"{ARTIFACT_DIR_STAMP}-{execution_id}"
    (get_artifacts_storage_path() / dir_name).mkdir(parents=True, exist_ok=True)
    return dir_name


def artifact_dir_path(artifact_dir: str) -> Path:
    return get_artifacts_storage_path() / artifact_dir


def _store_execution(execution: dict[str, Any]) -> None:
    exec_storage._save_execution(execution)
    exec_storage._execution_storage[execution["id"]] = execution


def make_minimal_execution(
    status: str,
    *,
    with_artifact_dir: bool = True,
    name: str = "Guard Execution",
    entity_type: str = "test",
    triggered_by: str = "dev",
    started_offset: float = 0.0,
    duration: float = 1,
) -> str:
    """Bare cover sheet + composition for endpoint guard and listing tests."""
    execution_id = str(uuid.uuid4())
    execution: dict[str, Any] = {
        "id": execution_id,
        "name": name,
        "entity_type": entity_type,
        "entity_id": str(uuid.uuid4()),
        "environment_id": str(uuid.uuid4()),
        "triggered_by": triggered_by,
        "status": status,
        "started_at": iso(started_offset),
        "run_id": execution_id,
    }
    if status in ("passed", "failed", "stopped", "skipped"):
        execution["ended_at"] = iso(started_offset + duration)
        execution["duration"] = duration
    if with_artifact_dir:
        execution["artifact_dir"] = make_artifact_dir(execution_id)
    _store_execution(execution)
    exec_storage._save_composition(execution_id, {"suites": []})
    return execution_id
