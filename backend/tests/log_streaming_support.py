"""Clearing of the live log state, each session's drainer included."""

from wavecore.api.services import log_streaming_service


def clear_log_streaming() -> None:
    """Forget every session's live log state and stop its drainer."""
    log_streaming_service._sequence_counters.clear()
    log_streaming_service._session_managers.clear()
    log_streaming_service._session_sink.clear()
    log_streaming_service._session_meta.clear()
    log_streaming_service._session_registries.clear()
    # Teardown changes the drainers, so their ids are taken first.
    for session_id in [*log_streaming_service._session_drainers]:
        log_streaming_service._teardown_session_drainer(session_id)
    log_streaming_service._session_queues.clear()
