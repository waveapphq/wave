"""Log streaming for the Execution Detail console and the Workbench viewer.

Two kinds of log sinks live here:

- **Tracked sinks**: a workbench session mapped to a
  ``(execution_id, run_id)`` pair. Every log line is appended to
  ``logs/<run_id>.yaml`` via the executions storage layer (one small file
  per test, O(1) append), and the entry is broadcast on two WebSocket
  topics:

    - ``log:<child_session_id>`` - the per-test viewer.
    - ``log:<execution_id>``    - the merged stream the Execution Detail
      page subscribes to. This is pub/sub only; nothing writes a merged
      log file on disk.

- **Ephemeral sinks**: a workbench session with no tracked-execution
  mapping (single tests opened from the Workbench without starting a
  tracked run). Logs live only in memory and only ever go out via the
  session's own topic.

Historical log retrieval for tracked executions is served from disk via
``_tail_logs`` in the storage layer.
Ephemeral sessions are served from their in-memory buffer.
"""

import asyncio
import logging
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any

from wavecore.api.exceptions import ValidationException
from wavecore.api.services import log_level
from wavecore.api.services.executions._storage import (
    MergedCursor,
    _append_chronology,
    _append_log,
    _execution_storage,
    _load_merged_logs,
    _load_test_logs,
    _runtime_state,
    _tail_logs,
)
from wavecore.core.logging.formatter import cap_message
from wavecore.core.logging.log_safe import log_safe
from wavecore.core.secrets import masking_settings
from wavecore.core.secrets.masking import mask_text
from wavecore.core.secrets.registry import SecretRegistry
from wavecore.core.utf8_text import writable_text

if TYPE_CHECKING:
    from wavecore.api.websocket.manager import WebSocketManager


# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------


LOG_LEVEL_HIERARCHY: dict[str, int] = {
    "DEBUG": 0,
    "INFO": 1,
    "WARN": 2,
    "ERROR": 3,
    "FATAL": 4,
}

VALID_LOG_LEVELS = set(LOG_LEVEL_HIERARCHY.keys())

_ERROR_LEVELS = frozenset({"ERROR", "FATAL"})
_SYSTEM = "SYSTEM"

_logger = logging.getLogger(__name__)


def _utc_now() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


# ---------------------------------------------------------------------------
# In-memory state
# ---------------------------------------------------------------------------


# Ephemeral-only session buffers. Tracked sessions skip the buffer entirely.
_session_logs: dict[str, list[dict[str, Any]]] = {}
_sequence_counters: dict[str, int] = {}

# Tracked mapping: child workbench session_id -> (execution_id, run_id).
# Written to by ``register_log_sink``; cleared by ``unregister_log_sink``.
_session_sink: dict[str, tuple[str, str]] = {}
_session_meta: dict[str, dict[str, Any]] = {}

# The lowest level a Workbench run writes; a tracked run's is in its runtime state.
_session_levels: dict[str, str] = {}

# The sessions whose lines share one console, oldest first, keyed by each of them.
_consoles: dict[str, list[str]] = {}

# How many error lines each session, and each tracked execution, holds.
_session_errors: dict[str, int] = {}
_execution_errors: dict[str, int] = {}

# WebSocket broadcast managers.
_broadcast_manager: "WebSocketManager | None" = None
_session_managers: dict[str, "WebSocketManager"] = {}

# One ordered queue + single drainer task per session so every subscriber
# receives console lines in log order.
# None in a queue ends its session: everything held for it goes once the lines before it are sent.
_session_queues: dict[str, "asyncio.Queue[tuple[WebSocketManager, dict[str, Any]] | None]"] = {}
_session_drainers: dict[str, "asyncio.Task[None]"] = {}

# Per-run secret registries for value-scrubbing log text (REQ-3.1.3.5).
_session_registries: dict[str, SecretRegistry] = {}


# ---------------------------------------------------------------------------
# Manager wiring
# ---------------------------------------------------------------------------


def set_broadcast_manager(manager: "WebSocketManager") -> None:
    global _broadcast_manager
    _broadcast_manager = manager


def clear_broadcast_manager() -> None:
    global _broadcast_manager
    _broadcast_manager = None


def register_session_manager(session_id: str, manager: "WebSocketManager") -> None:
    _session_managers[session_id] = manager


def unregister_session_manager(session_id: str) -> None:
    _session_managers.pop(session_id, None)


# ---------------------------------------------------------------------------
# Tracked-session mapping
# ---------------------------------------------------------------------------


def register_log_sink(
    session_id: str,
    execution_id: str,
    run_id: str,
    test_id: str | None = None,
) -> None:
    """Route logs for ``session_id`` to ``logs/<run_id>.yaml`` under
    ``execution_id`` and publish them on ``log:<execution_id>`` too.
    """
    _session_sink[session_id] = (execution_id, run_id)
    meta: dict[str, Any] = {}
    if test_id is not None:
        meta["test_id"] = test_id
    if meta:
        _session_meta[session_id] = meta


def unregister_log_sink(session_id: str) -> None:
    _session_sink.pop(session_id, None)
    _session_meta.pop(session_id, None)


def set_level(session_id: str, level: str) -> None:
    """The lowest level the session's run writes, from its next line on."""
    _session_levels[session_id] = level


def _level_in_force(owner_id: str) -> str:
    """What a session or an execution writes from: its own level, else the Run Log Level."""
    held = _session_levels.get(owner_id)
    if held is not None:
        return held
    execution_id = _session_sink.get(owner_id, (owner_id, ""))[0]
    started_with = (_runtime_state.get(execution_id) or {}).get("log_level")
    return started_with or log_level.run_level()


def _is_written(owner_id: str, level: str) -> bool:
    """Whether a line is written at all; an unknown level is, so its entry refuses it."""
    severity = LOG_LEVEL_HIERARCHY.get(level)
    return severity is None or severity >= LOG_LEVEL_HIERARCHY[_level_in_force(owner_id)]


def join_console(session_id: str, console: list[str]) -> None:
    """Add a session's lines after those of the console's earlier ones."""
    _sequence_counters[session_id] = len(_lines_of(console))
    console.append(session_id)
    _consoles[session_id] = console


def register_secret_registry(session_id: str, registry: SecretRegistry) -> None:
    """Attach the run's SecretRegistry so every log line scrubs its values."""
    _session_registries[session_id] = registry


def get_secret_registry(session_id: str) -> SecretRegistry | None:
    """The registry attached to ``session_id``, or None (used by terminal twins)."""
    return _session_registries.get(session_id)


def scrub_message(
    session_id: str,
    message: str,
    source: str,
    unmask: bool | None = None,
    block_id: str | None = None,
    *,
    force_mask: bool = False,
) -> str:
    """Value-scrub ``message`` with the session's registry.

    A block-attributed line carries its resolved per-block reveal in ``unmask``
    (``True`` reveal, ``False`` mask); that choice is authoritative and an
    explicit ``mask`` stays masked even under a system-wide run-output reveal.
    A SYSTEM line or a line with no per-block choice (``unmask is None``)
    follows the system ``run_output`` default. ``block_id`` exempts that block's
    own per-field-revealed values from the scrub. ``force_mask`` is the at-rest
    form for persisted records (disk logs, reports): the temporary system
    run-output reveal never persists, but a block's own per-field reveal (a
    persistent config, registered exempt) still shows in that block's own lines.
    """
    registry = _session_registries.get(session_id)
    if registry is None:
        return cap_message(message)
    if force_mask:
        return cap_message(mask_text(message, registry.scan_values(exclude_for_block=block_id)))
    if unmask is not None and source != "SYSTEM":
        if unmask:
            return cap_message(message)
        return cap_message(mask_text(message, registry.scan_values(exclude_for_block=block_id)))
    if masking_settings.is_run_output_revealed():
        return cap_message(message)
    return cap_message(mask_text(message, registry.scan_values(exclude_for_block=block_id)))


# ---------------------------------------------------------------------------
# Log entry creation
# ---------------------------------------------------------------------------


def _build_entry(
    level: str,
    message: str,
    source: str,
    block_id: str | None = None,
    variant: str | None = None,
) -> dict[str, Any]:
    if level not in VALID_LOG_LEVELS:
        raise ValidationException(
            f"Invalid log level '{level}'. Must be one of: {', '.join(VALID_LOG_LEVELS)}"
        )
    import uuid

    entry: dict[str, Any] = {
        "id": str(uuid.uuid4()),
        "timestamp": _utc_now(),
        "level": level,
        "message": cap_message(message),
        "source": source,
        "blockId": block_id,
    }
    if variant:
        entry["variant"] = variant
    return entry


def create_log_entry(
    level: str,
    message: str,
    source: str,
    block_id: str | None = None,
    session_id: str | None = None,
    variant: str | None = None,
) -> dict[str, Any]:
    """Create a log entry carrying a session-scoped ``sequence`` for
    in-memory callers (ephemeral sessions, the workbench viewer)."""
    entry = _build_entry(level, message, source, block_id=block_id, variant=variant)
    sequence = 0
    if session_id:
        sequence = _get_next_sequence(session_id)
    entry["sequence"] = sequence
    return entry


def _get_next_sequence(session_id: str) -> int:
    """Monotonic per-session counter for ephemeral in-memory buffers."""
    if session_id not in _sequence_counters:
        logs = _session_logs.get(session_id, [])
        if logs:
            _sequence_counters[session_id] = max(log.get("sequence", -1) for log in logs) + 1
        else:
            _sequence_counters[session_id] = 0
    seq = _sequence_counters[session_id]
    _sequence_counters[session_id] = seq + 1
    return seq


# ---------------------------------------------------------------------------
# Log ingestion
# ---------------------------------------------------------------------------


def emit_scope_log(
    execution_id: str,
    scope_kind: str,
    message: str,
    *,
    level: str = "INFO",
    source: str = "SYSTEM",
    variant: str | None = None,
    suite_id: str | None = None,
) -> dict[str, Any] | None:
    """Append a regression- or suite-level log entry to ``logs.yaml`` and
    broadcast it on the parent execution's log topic; None for a line below
    the level the execution writes, which goes nowhere.

    ``scope_kind`` is ``"regression"`` or ``"suite"``. Suite-level logs
    must supply ``suite_id``. These are the persisted companions to the
    per-test log files: boundary banners, scope-plugin output, etc.
    """
    if not _is_written(execution_id, level):
        return None
    entry = _build_entry(level, message, source, variant=variant)
    chronology_entry: dict[str, Any] = {"type": scope_kind, **entry}
    if scope_kind == "suite" and suite_id is not None:
        chronology_entry["suite_id"] = suite_id
    _append_chronology(execution_id, chronology_entry)
    broadcast_entry = {**entry, "scope_kind": scope_kind}
    if scope_kind == "suite" and suite_id is not None:
        broadcast_entry["suite_id"] = suite_id
    _count_execution_error(execution_id, level)
    _publish(execution_id, {**broadcast_entry, "errors": _execution_errors[execution_id]})
    return broadcast_entry


def emit_test_reference(execution_id: str, run_id: str) -> None:
    """Record a ``{type: "test", run_id}`` reference in ``logs.yaml``.

    Called by the sequential driver at test-dispatch time - BEFORE the
    first log arrives - so reassembly can always expand per-test log
    files, including during a live run or after a crash.
    """
    _append_chronology(execution_id, {"type": "test", "run_id": run_id})


def add_log(
    session_id: str,
    level: str,
    message: str,
    source: str,
    block_id: str | None = None,
    variant: str | None = None,
    unmask: bool | None = None,
) -> dict[str, Any] | None:
    """Ingest a log line from a workbench session and route it to the
    right sinks (disk + WebSocket pub/sub); None for a line below the level
    the run writes, which goes nowhere.

    Tracked sessions (``register_log_sink`` was called for ``session_id``)
    append to ``logs/<run_id>.yaml`` with a per-file ``seq`` and publish on
    both the child topic and the parent execution topic. Ephemeral sessions
    keep the entry in memory and broadcast on the child topic only.
    Message text is value-scrubbed at this chokepoint (REQ-3.1.3.5); a
    block-attributed ``unmask`` (``True``/``False``) is authoritative, while
    ``None`` (generic / SYSTEM lines) follows the system run-output default.
    The live broadcast (and the in-memory buffer that replays it to the live
    console) carries this reveal-aware form; the persisted disk log is always
    masked, so a reveal window never bakes plaintext into the stored record.
    """
    # A lone surrogate reads as its escape on every sink (REQ-4.6.9).
    message = writable_text(message)
    written = _is_written(session_id, level)
    if block_id:
        _note_block_line(session_id, block_id, level, message, source, written)
    if not written:
        return None
    live_message = scrub_message(session_id, message, source, unmask=unmask, block_id=block_id)
    sink = _session_sink.get(session_id)
    if sink is None:
        entry = create_log_entry(
            level=level,
            message=live_message,
            source=source,
            block_id=block_id,
            session_id=session_id,
            variant=variant,
        )
        _session_logs.setdefault(session_id, []).append(entry)
        if level in _ERROR_LEVELS:
            _session_errors[session_id] = _session_errors.get(session_id, 0) + 1
        _publish(session_id, {**entry, "errors": error_count(session_id)})
        return entry

    stored_message = scrub_message(session_id, message, source, block_id=block_id, force_mask=True)
    execution_id, run_id = sink
    disk_entry = _build_entry(level, stored_message, source, block_id=block_id, variant=variant)
    seq = _append_log(execution_id, run_id, disk_entry)
    meta = _session_meta.get(session_id, {})
    broadcast_entry: dict[str, Any] = {
        **disk_entry,
        "message": live_message,
        "seq": seq,
        "run_id": run_id,
    }
    if "test_id" in meta:
        broadcast_entry["test_id"] = meta["test_id"]
    _count_execution_error(execution_id, level)
    live_entry = {**broadcast_entry, "errors": _execution_errors[execution_id]}
    _publish(session_id, live_entry)
    _publish(execution_id, live_entry)
    return broadcast_entry


def _note_block_line(
    session_id: str, block_id: str, level: str, message: str, source: str, written: bool
) -> None:
    """Keep a Block's start, end and error with its run, whatever level the run writes.

    The error is the Block's first ERROR line; the engine's own, which gives an Assert its
    reason, is kept beside it. ``written`` marks one the run's lines hold too.
    """
    from wavecore.api.services.workbench._common import _get_session

    session = _get_session(session_id)
    if session is None:
        return
    now = _utc_now()
    new: dict[str, Any] = {"started_at": now, "ended_at": now, "errors": []}
    run = session.setdefault("block_runs", {}).setdefault(block_id, new)
    run["ended_at"] = now
    if level not in _ERROR_LEVELS:
        return
    errors: list[dict[str, Any]] = run["errors"]
    sources = [error["source"] for error in errors]
    if not sources or (source == _SYSTEM and _SYSTEM not in sources):
        errors.append(
            {
                "level": level,
                "message": scrub_message(
                    session_id, message, source, block_id=block_id, force_mask=True
                ),
                "source": source,
                "timestamp": now,
                "written": written,
            }
        )


def _count_execution_error(execution_id: str, level: str) -> None:
    """Count a line just stored; the first one of this process counts the stored ones too."""
    held = _execution_errors.get(execution_id)
    if held is None:
        _execution_errors[execution_id] = count_errors(_load_merged_logs(execution_id))
    elif level in _ERROR_LEVELS:
        _execution_errors[execution_id] = held + 1


def count_errors(lines: Iterable[dict[str, Any]]) -> int:
    return sum(1 for line in lines if line.get("level") in _ERROR_LEVELS)


def error_count(topic_id: str) -> int:
    """The error lines of a tracked execution, or of the console a session's lines stand in."""
    if topic_id in _execution_storage:
        return count_errors(_load_merged_logs(topic_id))
    return sum(_session_errors.get(session_id, 0) for session_id in _console_of(topic_id))


# ---------------------------------------------------------------------------
# WebSocket publication
# ---------------------------------------------------------------------------


def _publish(session_id: str, entry: dict[str, Any]) -> None:
    manager = _session_managers.get(session_id) or _broadcast_manager
    if manager is None:
        return
    _schedule_broadcast(manager, session_id, entry)


def _schedule_broadcast(
    manager: "WebSocketManager", session_id: str, entry: dict[str, Any]
) -> None:
    """Enqueue onto the session's ordered queue; the drainer sends in log order."""
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return
    queue = _session_queues.get(session_id)
    if queue is None:
        queue = asyncio.Queue()
        _session_queues[session_id] = queue
    queue.put_nowait((manager, entry))
    if session_id not in _session_drainers:
        _session_drainers[session_id] = loop.create_task(
            _drain_session_broadcasts(session_id, queue)
        )


async def _drain_session_broadcasts(
    session_id: str, queue: "asyncio.Queue[tuple[WebSocketManager, dict[str, Any]] | None]"
) -> None:
    """Single consumer per session: delivers queued entries strictly FIFO."""
    while (item := await queue.get()) is not None:
        manager, entry = item
        try:
            await _broadcast_entry(manager, session_id, entry)
        except Exception:
            # One bad entry must never end the session's stream; CancelledError
            # is a BaseException, so teardown still stops this task.
            # CodeQL exclusion: CQL-LOG-001
            _logger.exception("Log broadcast failed for session %s", log_safe(session_id))
        queue.task_done()
    # This task ends by itself, so the teardown must not cancel it.
    _session_drainers.pop(session_id, None)
    _clear_session_logs(session_id)


async def _broadcast_entry(
    manager: "WebSocketManager", session_id: str, entry: dict[str, Any]
) -> None:
    topic = get_log_topic(session_id)
    log_level_severity = LOG_LEVEL_HIERARCHY[entry["level"]]

    # Snapshot: a tab connecting or closing mid-send mutates the live map.
    for conn_id, metadata in manager._metadata.copy().items():
        if topic not in metadata.subscriptions:
            continue
        sub_level = manager.get_log_subscription_level(conn_id, session_id)
        if sub_level is None:
            continue
        min_severity = LOG_LEVEL_HIERARCHY.get(sub_level, 0)
        if log_level_severity < min_severity:
            continue
        event = {
            "type": "event",
            "topic": topic,
            "payload": entry,
            "timestamp": _utc_now(),
        }
        websocket = manager.active_connections.get(conn_id)
        if websocket:
            try:
                await websocket.send_json(event)
            except Exception:
                pass


# ---------------------------------------------------------------------------
# Readers
# ---------------------------------------------------------------------------


def get_logs(session_id: str) -> list[dict[str, Any]]:
    """Return the in-memory log buffer for an ephemeral session.

    Tracked executions do not use the in-memory buffer; call
    ``fetch_execution_logs`` or ``fetch_run_logs`` instead.
    """
    return _session_logs.get(session_id, [])


def _console_of(session_id: str) -> list[str]:
    return _consoles.get(session_id, [session_id])


def _lines_of(sessions: Sequence[str]) -> list[dict[str, Any]]:
    return [line for session_id in sessions for line in get_logs(session_id)]


def console_lines(session_id: str) -> list[dict[str, Any]]:
    """The lines of every run in the session's console, the first run's first."""
    return _lines_of(_console_of(session_id))


@dataclass(frozen=True)
class LogFilter:
    """What a console shows: errors only wins over the two others."""

    level: str = "DEBUG"
    errors_only: bool = False
    system_logs: bool = True

    def shows(self, line: dict[str, Any]) -> bool:
        level = line.get("level", "DEBUG")
        if self.errors_only:
            return level in _ERROR_LEVELS
        if not self.system_logs and line.get("source") == _SYSTEM:
            return False
        return LOG_LEVEL_HIERARCHY.get(level, 0) >= LOG_LEVEL_HIERARCHY[self.level]


def log_counts(lines: Sequence[dict[str, Any]], shown: LogFilter) -> dict[str, Any]:
    """The counts a console shows, and the lowest level any of the lines was written at."""
    severities = {LOG_LEVEL_HIERARCHY.get(line.get("level", "DEBUG"), 0) for line in lines}
    levels = list(LOG_LEVEL_HIERARCHY)
    return {
        "lowest_level": levels[min(severities)] if severities else None,
        "all": len(lines),
        "visible": sum(1 for line in lines if shown.shows(line)),
        "errors": count_errors(lines),
    }


def read_session_logs(
    sessions: Sequence[str], shown: LogFilter, start: int, offset: int, limit: int
) -> dict[str, Any]:
    """A page of the lines of several sessions after the first ``start``, with their counts."""
    lines = _lines_of(sessions)[start:]
    page = [line for line in lines if shown.shows(line)][offset : offset + limit]
    return {"lines": page, **log_counts(lines, shown)}


def fetch_execution_logs(
    execution_id: str,
    before: MergedCursor | None,
    limit: int,
    shown: LogFilter | None = None,
    start: int = 0,
) -> tuple[list[dict[str, Any]], MergedCursor | None]:
    """Paginated merged log stream for a tracked execution.

    Returns ``(entries, prev_cursor)``. ``prev_cursor`` is ``None`` when
    the start of history has been reached. Entries come back in
    chronological order (oldest first) and carry their ``run_id`` +
    per-file ``seq`` so the FE can dedupe against live WS pushes. ``shown``
    filters before the page is cut.
    """
    return _tail_logs(execution_id, before, limit, (shown or LogFilter()).shows, start)


def fetch_run_logs(execution_id: str, run_id: str) -> list[dict[str, Any]]:
    """Full log history for a single test run (Historical Test Canvas)."""
    entries = _load_test_logs(execution_id, run_id)
    return [{**e, "run_id": run_id} for e in entries]


def filter_logs_by_level(logs: list[dict[str, Any]], level: str) -> list[dict[str, Any]]:
    if level not in VALID_LOG_LEVELS:
        raise ValidationException(
            f"Invalid log level '{level}'. Must be one of: {', '.join(VALID_LOG_LEVELS)}"
        )
    min_severity = LOG_LEVEL_HIERARCHY[level]
    return [log for log in logs if LOG_LEVEL_HIERARCHY.get(log["level"], 0) >= min_severity]


# ---------------------------------------------------------------------------
# Convenience helpers
# ---------------------------------------------------------------------------


def get_log_topic(session_id: str) -> str:
    return f"log:{session_id}"


def _teardown_session_drainer(session_id: str) -> None:
    task = _session_drainers.pop(session_id, None)
    if task is not None and not task.get_loop().is_closed():
        task.cancel()
    _session_queues.pop(session_id, None)


def clear_when_sent(session_id: str) -> None:
    """Free everything held for a session's console once every line written so far is sent."""
    if session_id in _session_drainers:
        _session_queues[session_id].put_nowait(None)
    else:
        _clear_session_logs(session_id)


def free_all() -> None:
    """Forget every session's console state and stop the drainers, at shutdown."""
    held = (_session_logs, _session_managers, _session_sink, _session_registries)
    for session_id in {*_session_drainers, *_consoles, *(key for state in held for key in state)}:
        _clear_session_logs(session_id)
    _execution_errors.clear()


def _clear_session_logs(session_id: str) -> None:
    """Free everything held for a session's console."""
    _session_logs.pop(session_id, None)
    _sequence_counters.pop(session_id, None)
    _session_levels.pop(session_id, None)
    _session_errors.pop(session_id, None)
    _consoles.pop(session_id, None)
    _session_managers.pop(session_id, None)
    _session_sink.pop(session_id, None)
    _session_meta.pop(session_id, None)
    _session_registries.pop(session_id, None)
    _teardown_session_drainer(session_id)
