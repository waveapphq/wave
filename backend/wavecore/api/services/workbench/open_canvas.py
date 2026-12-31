"""What belongs to the open canvas: the Test, or the Function opened on its own, in the Workbench.

Its runs share one console and one set of files, and a reset may keep either, so the lines, the
files and the sessions of every run belong to the canvas and go when it closes (REQ-3.4.2.7).
"""

import asyncio
from dataclasses import dataclass, field
from functools import partial

from wavecore.api.services import artifact_service, log_streaming_service
from wavecore.api.services.workbench import _common as _wb_common
from wavecore.api.services.workbench._common import DEFAULT_USER_ID


@dataclass(frozen=True)
class ResetChoices:
    """What a reset clears beside the run state, which always goes.

    Values set by hand live in the session, so they go with it: a page that keeps variable or
    input values sends them again with its next run.
    """

    console_logs: bool = True
    variable_values: bool = True
    input_values: bool = True
    files: bool = True


_EVERYTHING = ResetChoices()


@dataclass
class _Canvas:
    # The Test or the Function.
    entity_id: str | None = None
    # Every run's session since the canvas was opened, oldest first; the lines stay under them.
    sessions: list[str] = field(default_factory=list)
    # The session whose folder holds files a reset kept, until the next run takes them over.
    kept_files_of: str | None = None


_canvases: dict[str, _Canvas] = {}


def sessions_of(user_id: str = DEFAULT_USER_ID) -> list[str]:
    """The sessions of the user's open canvas, oldest first; none without one."""
    return _canvases.get(user_id, _Canvas()).sessions


def begin_run(user_id: str, entity_id: str, session_id: str, reset: ResetChoices | None) -> None:
    """Take a run's session into its canvas: another Test's or Function's is closed and the reset
    is done first, and files a reset kept become the run's."""
    # An ID that names no folder of its own is refused before anything is cleared.
    artifact_service.session_artifacts_dir(session_id)
    if _canvases.get(user_id, _Canvas(entity_id)).entity_id != entity_id:
        close(user_id)
    elif reset is not None:
        clear(user_id, reset)
    canvas = _canvases.setdefault(user_id, _Canvas(entity_id))
    if canvas.kept_files_of is not None:
        artifact_service.move_session_artifacts(canvas.kept_files_of, session_id)
        canvas.kept_files_of = None
    log_streaming_service.join_console(session_id, canvas.sessions)


def drop_kept_files(user_id: str) -> None:
    """Delete files a reset kept, which a run started outside the Workbench replaces."""
    canvas = _canvases.get(user_id)
    if canvas is not None and canvas.kept_files_of is not None:
        artifact_service.wipe_session_artifacts(canvas.kept_files_of)
        canvas.kept_files_of = None


def files_folder(entity_id: str | None = None, user_id: str = DEFAULT_USER_ID) -> str | None:
    """The folder artifact:// names on the open canvas: its session's, else the kept files'.

    ``entity_id`` asks for the files of that Test only.
    """
    active = _wb_common._user_active_session.get(user_id, "")
    session = _wb_common._workbench_sessions.get(active)
    canvas = _canvases.get(user_id, _Canvas())
    holder = canvas.entity_id if session is None else session.get("test_id")
    if entity_id is not None and holder != entity_id:
        return None
    if session is not None:
        folder: str | None = session.get("artifacts_dir")
        return folder
    if canvas.kept_files_of is None:
        return None
    return str(artifact_service.session_artifacts_dir(canvas.kept_files_of))


def clear(user_id: str, choices: ResetChoices) -> bool:
    """End every session of the canvas and clear what the choices name; False with none open."""
    active = _wb_common._user_active_session.pop(user_id, None)
    canvas = _canvases.pop(user_id, None)
    if active is None and canvas is None:
        return False
    canvas = canvas or _Canvas()
    holder = active if active in canvas.sessions else canvas.kept_files_of
    kept = None if choices.files else holder
    ending = [*canvas.sessions, active, canvas.kept_files_of]
    unwinding = _end_sessions(ending, kept, forgets_lines=choices.console_logs)
    if choices.console_logs:
        for session_id in canvas.sessions:
            if session_id not in unwinding:
                log_streaming_service._clear_session_logs(session_id)
        canvas.sessions = []
    canvas.kept_files_of = kept
    if canvas.sessions or kept is not None:
        _canvases[user_id] = canvas
    return True


def _end_sessions(ending: list[str | None], kept: str | None, forgets_lines: bool) -> set[str]:
    """End each session once and wipe its files but the kept one's; those still unwinding."""
    unwinding: set[str] = set()
    for session_id in dict.fromkeys(ending):
        if session_id is None:
            continue
        if end_session(session_id, forgets_lines=forgets_lines):
            unwinding.add(session_id)
        # Wipe-by-id only touches sessions/; tracked execution dirs stay.
        if session_id != kept:
            artifact_service.wipe_session_artifacts(session_id)
    return unwinding


def end_session(session_id: str, forgets_lines: bool = False) -> bool:
    """Cancel the session's run, close the SSH sessions it left open and forget it.

    True while the canceled run still unwinds: its lines then go after its last ones are sent.
    """
    session = _wb_common._workbench_sessions.get(session_id) or {}
    if session.get("status") in _wb_common.IN_PROGRESS_STATUSES:
        # The canceled run unwinds after its session is forgotten, so its end is kept here.
        session["stop_reason"] = "reset"
        _wb_common.record_end(session_id, session, _wb_common.WorkbenchStatus.STOPPED.value)
    task = _wb_common._active_tasks.pop(session_id, None)
    unwinds = task is not None and not task.done()
    if task is not None and unwinds:
        if forgets_lines:
            task.add_done_callback(partial(_forget_late_lines, session_id))
        task.cancel()
    _wb_common._drain_ssh_sessions(session_id)
    _wb_common._workbench_sessions.pop(session_id, None)
    return unwinds


def _forget_late_lines(session_id: str, _task: "asyncio.Task[None]") -> None:
    log_streaming_service.clear_when_sent(session_id)


def close(user_id: str = DEFAULT_USER_ID) -> bool:
    """The canvas closed: its lines, files, sessions and everything they hold go."""
    return clear(user_id, _EVERYTHING)


def close_all() -> None:
    """Close every open canvas, at shutdown."""
    for user_id in [*_canvases]:
        close(user_id)
