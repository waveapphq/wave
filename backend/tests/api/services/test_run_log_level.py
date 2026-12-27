"""A line below the Run Log Level is written nowhere (REQ-4.7.18, REQ-3.7.2.6)."""

import logging
import uuid
from collections.abc import Callable
from typing import Any

import pytest

from tests import log_streaming_support
from wavecore.api.services import log_streaming_service
from wavecore.api.services.executions import _storage as exec_storage
from wavecore.api.services.executions._sequential import _BoundaryBanners
from wavecore.api.services.workbench._common import _add_execution_log
from wavecore.api.services.workbench.remote_exec import _replay_remote_logs
from wavecore.logging.session_logger import SessionLogger

LEVELS = ["DEBUG", "INFO", "WARN", "ERROR", "FATAL"]
ABOVE_DEBUG = LEVELS[1:]
RUN_ID = "run-of-the-test"


def _engine(session_id: str) -> None:
    for level in LEVELS:
        _add_execution_log(session_id, level, f"a {level} line", "SYSTEM", block_id="b1")


def _block(session_id: str) -> None:
    logger = SessionLogger(session_id, "Log : Say it", block_id="b1")
    for level in LEVELS:
        getattr(logger, level.lower())(f"a {level} line")


def _remote_host(session_id: str) -> None:
    captured = [{"level": level, "message": f"a {level} line"} for level in LEVELS]
    _replay_remote_logs(captured, session_id, "Shell Script : Remote", "b1")


WRITERS = [
    pytest.param(_engine, id="the-engine"),
    pytest.param(_block, id="a-block"),
    pytest.param(_remote_host, id="a-remote-host"),
]


def _at_or_above(level: str) -> list[str]:
    return [f"a {name} line" for name in LEVELS[LEVELS.index(level) :]]


def _server_lines(records: list[logging.LogRecord]) -> list[str]:
    """What reached WAVE's own log, without the source in front of each line."""
    return [
        record.getMessage()[record.getMessage().index("a ") :]
        for record in records
        if record.name == "wavecore.execution"
    ]


class _Sent:
    """Records what the live stream would send, by session or execution id."""

    def __init__(self) -> None:
        self.messages: list[tuple[str, str]] = []

    def publish(self, topic_id: str, entry: dict[str, Any], *_: Any, **__: Any) -> None:
        self.messages.append((topic_id, entry["message"]))


@pytest.fixture
def sent(monkeypatch: pytest.MonkeyPatch) -> _Sent:
    recorder = _Sent()
    monkeypatch.setattr(log_streaming_service, "_publish", recorder.publish)
    return recorder


@pytest.fixture
def session_id() -> Any:
    held = str(uuid.uuid4())
    yield held
    log_streaming_service._clear_session_logs(held)


@pytest.fixture
def execution_id() -> Any:
    """A Suite run in progress in the store."""
    exec_storage._clear_storage()
    log_streaming_support.clear_log_streaming()
    held = str(uuid.uuid4())
    record = {
        "id": held,
        "entity_type": "suite",
        "entity_id": str(uuid.uuid4()),
        "status": "running",
    }
    exec_storage._execution_storage[held] = record
    exec_storage._save_execution(record)
    yield held
    log_streaming_support.clear_log_streaming()
    exec_storage._clear_storage()


class TestAWorkbenchRun:
    @pytest.mark.parametrize("level", ABOVE_DEBUG)
    @pytest.mark.parametrize("write", WRITERS)
    def test_lines_below_the_level_reach_neither_the_console_nor_waves_own_log(
        self,
        load_config: Callable[..., Any],
        session_id: str,
        sent: _Sent,
        wavecore_log: list[logging.LogRecord],
        write: Callable[[str], None],
        level: str,
    ) -> None:
        load_config({"logging": {"run_level": level}})

        write(session_id)

        written = [entry["message"] for entry in log_streaming_service.get_logs(session_id)]
        assert written == _at_or_above(level)
        assert [message for _topic, message in sent.messages] == _at_or_above(level)
        assert _server_lines(wavecore_log) == _at_or_above(level)

    @pytest.mark.parametrize("write", WRITERS)
    def test_a_config_that_names_no_level_writes_from_info(
        self, load_config: Callable[..., Any], session_id: str, write: Callable[[str], None]
    ) -> None:
        load_config({})

        write(session_id)

        written = [entry["message"] for entry in log_streaming_service.get_logs(session_id)]
        assert written == _at_or_above("INFO")

    @pytest.mark.parametrize("write", WRITERS)
    def test_every_line_is_written_at_debug(
        self,
        load_config: Callable[..., Any],
        session_id: str,
        wavecore_log: list[logging.LogRecord],
        write: Callable[[str], None],
    ) -> None:
        load_config({"logging": {"run_level": "DEBUG"}})

        write(session_id)

        written = [entry["message"] for entry in log_streaming_service.get_logs(session_id)]
        assert written == _at_or_above("DEBUG")
        assert _server_lines(wavecore_log) == _at_or_above("DEBUG")

    def test_waves_own_level_says_nothing_about_what_a_run_writes(
        self,
        load_config: Callable[..., Any],
        monkeypatch: pytest.MonkeyPatch,
        session_id: str,
    ) -> None:
        monkeypatch.setenv("WAVE_LOG_LEVEL", "FATAL")
        load_config({"logging": {"level": "FATAL", "run_level": "WARN"}})

        _engine(session_id)

        written = [entry["message"] for entry in log_streaming_service.get_logs(session_id)]
        assert written == _at_or_above("WARN")


class TestATrackedRun:
    @pytest.mark.parametrize("level", ABOVE_DEBUG)
    @pytest.mark.parametrize("write", WRITERS)
    def test_lines_below_the_level_are_neither_stored_nor_sent(
        self,
        load_config: Callable[..., Any],
        session_id: str,
        execution_id: str,
        sent: _Sent,
        wavecore_log: list[logging.LogRecord],
        write: Callable[[str], None],
        level: str,
    ) -> None:
        load_config({"logging": {"run_level": level}})
        log_streaming_service.register_log_sink(session_id, execution_id, RUN_ID)

        write(session_id)

        stored = exec_storage._load_test_logs(execution_id, RUN_ID)
        assert [entry["message"] for entry in stored] == _at_or_above(level)
        assert {topic for topic, _message in sent.messages} == {session_id, execution_id}
        assert len(sent.messages) == 2 * len(stored)
        assert _server_lines(wavecore_log) == _at_or_above(level)

    @pytest.mark.parametrize("entity_type", ["suite", "regression"])
    @pytest.mark.parametrize("level", ["WARN", "ERROR", "FATAL"])
    def test_a_banner_below_the_level_is_neither_stored_nor_sent(
        self,
        load_config: Callable[..., Any],
        execution_id: str,
        sent: _Sent,
        entity_type: str,
        level: str,
    ) -> None:
        load_config({"logging": {"run_level": level}})
        banners = _BoundaryBanners(execution_id, entity_type, "Nightly")
        banners.start()
        banners.finish("passed")

        assert exec_storage._load_chronology(execution_id) == []
        assert sent.messages == []

    @pytest.mark.parametrize("entity_type", ["suite", "regression"])
    def test_the_banners_are_written_at_info(
        self,
        load_config: Callable[..., Any],
        execution_id: str,
        sent: _Sent,
        entity_type: str,
    ) -> None:
        load_config({"logging": {"run_level": "INFO"}})
        banners = _BoundaryBanners(execution_id, entity_type, "Nightly")
        banners.start()
        banners.finish("passed")

        name = entity_type.capitalize()
        messages = [
            f"{name} 'Nightly' execution started",
            f"{name} 'Nightly' finished with status: passed",
        ]
        stored = [entry["message"] for entry in exec_storage._load_chronology(execution_id)]
        assert stored == messages
        assert sent.messages == [(execution_id, message) for message in messages]

    def test_the_banner_of_a_shutdown_is_written_at_fatal(
        self, load_config: Callable[..., Any], execution_id: str
    ) -> None:
        load_config({"logging": {"run_level": "FATAL"}})
        banners = _BoundaryBanners(execution_id, "suite", "Nightly")
        banners.start()
        banners.finish("stopped")

        messages = [entry["message"] for entry in exec_storage._load_chronology(execution_id)]
        assert messages == ["Suite 'Nightly' canceled by backend shutdown"]

    @pytest.mark.parametrize("level", LEVELS)
    def test_the_place_of_a_test_is_recorded_at_every_level(
        self, load_config: Callable[..., Any], execution_id: str, level: str
    ) -> None:
        load_config({"logging": {"run_level": level}})

        log_streaming_service.emit_test_reference(execution_id, RUN_ID)

        assert exec_storage._load_chronology(execution_id) == [{"type": "test", "run_id": RUN_ID}]
