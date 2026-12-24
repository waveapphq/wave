"""Stored runs that give a Test, Suite or Regression its last status."""

import uuid
from typing import Any

from wavecore.api.services.executions import _storage as exec_storage

STARTED = "2026-11-02T08:00:00+00:00"
ENDED = "2026-11-02T08:42:00+00:00"


def store_run(entity_type: str, entity_id: str, status: str) -> str | None:
    """Store one tracked run of an entity and return the Last Run time its row shows."""
    record: dict[str, Any] = {
        "id": str(uuid.uuid4()),
        "entity_type": entity_type,
        "entity_id": entity_id,
        "name": f"{entity_type} run",
        "status": status,
        "started_at": STARTED,
    }
    if status != "running":
        record["ended_at"] = ENDED
    exec_storage._save_execution(record)
    exec_storage._execution_storage[record["id"]] = record
    return record.get("ended_at", STARTED)
