"""A pattern a user wrote, in a request on a remote host (REQ-3.4.1.2, REQ-3.4.1.3, PYRUN-12).

The request process matches there itself, with no second process. A Python Block's Timeout ends a
match under way, Stop ends the request process, and what is sent to the host needs nothing but the
standard library of its oldest interpreter.
"""

import os
import re
import subprocess
import sys
import time
from collections.abc import Iterator
from contextlib import contextmanager
from importlib import import_module
from pathlib import Path
from typing import Any

import pytest

from tests.core.remote_exec._vendorability import (
    import_sites,
    is_stdlib,
    parses_at_the_floor,
    post_floor_names,
)
from tests.core.remote_exec.test_bundle import _run_bundle, _run_bundle_lines
from tests.core.remote_exec.worker_harness import Answers, await_gone, await_true, cancel, send
from tests.pattern_process_support import (
    ENDLESS_TEXT,
    SLOW_PATTERN,
    command_line,
    live_processes,
)
from wavecore.core.remote_exec.bundle import _vendored_sources, build_bundle, worker_bootstrap
from wavecore.plugins._process_group import kill_group

# Far longer than the Timeout, and it ends, so a match nothing cuts short still answers.
LONG_TEXT = "a" * 28 + "!"
PATTERN_MODULES = [
    "wavecore.plugins._file_ops",
    "wavecore.plugins._local_process",
    "wavecore.plugins._local_process_runtime",
    "wavecore.plugins._local_process_watchdog",
    "wavecore.plugins._process_group",
    "wavecore.plugins._user_patterns",
]


@pytest.fixture(autouse=True)
def _no_coverage_in_children(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in [key for key in os.environ if key.startswith("COV_CORE_")]:
        monkeypatch.delenv(name)


def python_request(script: str, request_id: str = "r1", **settings: Any) -> dict[str, Any]:
    """A Python Block as WAVE sends it to the host, its failure recorded in the answer."""
    return {
        "id": request_id,
        "plugin_id": "python",
        "params": {
            "script": script,
            "stop_on_pattern": True,
            "on_error": "record",
            **settings,
        },
        "variables": {},
    }


def list_request(folder: Path, pattern: str, request_id: str = "r1") -> dict[str, Any]:
    return {
        "id": request_id,
        "plugin_id": "file-io",
        "params": {"operation": "list", "path": str(folder), "pattern": pattern},
        "variables": {},
    }


def outputs(answer: dict[str, Any]) -> dict[str, Any]:
    assert answer["status"] == "passed", answer["error"]
    found: dict[str, Any] = answer["return_value"]["outputs"]
    return found


class TestTheTimeoutOfAPythonBlock:
    """It ends a match in the request process, with the reason and message it has on WAVE."""

    @pytest.mark.parametrize("after", ["", "import time; time.sleep(30)"], ids=["ended", "running"])
    def test_it_ends_a_match_under_way(self, after: str) -> None:
        script = f"print({LONG_TEXT!r}, flush=True)\n{after}\n"

        started = time.monotonic()
        answer = _run_bundle(python_request(script, fail_pattern=SLOW_PATTERN, timeout=2))
        took = time.monotonic() - started

        assert took < 7
        result = outputs(answer)
        assert result["success"] is False
        assert result["reason"] == "Timeout"
        assert result["error"] == "Script timed out after 2 seconds"
        assert result["stdout"] == f"{LONG_TEXT}\n"

    def test_the_worker_answers_the_next_request(self) -> None:
        slow = python_request(f"print({LONG_TEXT!r})\n", pass_pattern=SLOW_PATTERN, timeout=1)
        quick = python_request("print('READY')\n", "r2", pass_pattern="^READY", timeout=20)

        started = time.monotonic()
        first, second = _run_bundle_lines([slow, quick])
        took = time.monotonic() - started

        assert took < 7
        assert outputs(first)["reason"] == "Timeout"
        assert outputs(second)["success"] is True


class TestWhatStaysAsItIs:
    """Matches, no matches and messages on the host are the ones of a run on WAVE."""

    @pytest.mark.parametrize(
        ("settings", "error"),
        [
            pytest.param(
                {"fail_pattern": "^ERROR"}, "Output matched the fail pattern: ERROR 1", id="match"
            ),
            pytest.param({"fail_pattern": "^WARN"}, "", id="no match"),
        ],
    )
    def test_a_python_block(self, settings: dict[str, str], error: str) -> None:
        answer = _run_bundle(python_request("print('ERROR 1')\n", **settings))

        assert outputs(answer)["error"] == error

    def test_a_file_io_list(self, tmp_path: Path) -> None:
        for name in ("report-1.json", "notes.txt"):
            (tmp_path / name).write_text("", encoding="utf-8")

        answer = _run_bundle(list_request(tmp_path, r"^report-.*\.json$"))

        assert outputs(answer)["count"] == 1


@contextmanager
def _host_worker() -> Iterator[subprocess.Popen[bytes]]:
    """The real bundle in a session of its own, as a remote host runs it."""
    payload = build_bundle("remote-worker")
    proc = subprocess.Popen(
        [sys.executable, "-S", "-c", worker_bootstrap()],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
    )
    assert proc.stdin is not None
    assert proc.stdout is not None
    try:
        proc.stdin.write(f"{len(payload)}\n".encode() + payload)
        proc.stdin.flush()
        yield proc
    finally:
        # Each request leads a group of its own, which the end of the worker's group spares.
        requests = [process.pid for process in live_processes() if process.parent == proc.pid]
        for group in (proc.pid, *requests):
            kill_group(group)
        proc.wait(timeout=5)
        proc.stdin.close()
        proc.stdout.close()


def _matching_request(worker: int) -> int | None:
    """The request process that burns the CPU, once it does."""
    return next(
        (
            process.pid
            for process in live_processes()
            if process.parent == worker and process.cpu_ticks >= 20
        ),
        None,
    )


class TestAStop:
    """A cancel during a match ends the request process, and it matched there itself."""

    @pytest.mark.parametrize("block", ["python", "file-io"])
    def test_the_request_process_ends(self, block: str, tmp_path: Path) -> None:
        (tmp_path / ENDLESS_TEXT).write_text("", encoding="utf-8")
        request = (
            python_request(f"print({ENDLESS_TEXT!r})\n", "held", fail_pattern=SLOW_PATTERN)
            if block == "python"
            else list_request(tmp_path, SLOW_PATTERN, "held")
        )
        with _host_worker() as proc:
            answers = Answers(proc)
            send(proc, request)
            assert await_true(lambda: _matching_request(proc.pid) is not None, 15)
            pid = _matching_request(proc.pid)
            assert pid is not None
            children = [p.pid for p in live_processes() if p.parent == pid]
            assert not [pid for pid in children if "pattern_process" in command_line(pid)]

            cancel(proc, "held")

            assert await_gone(pid)
            send(proc, python_request("print('on')\n", "after", fail_pattern="^ERROR"))
            assert answers.next(15)["id"] == "after"


class TestWhatIsSentToTheHost:
    """Standard library code only, for the host's oldest interpreter, and no pattern process."""

    def test_the_pattern_process_stays_on_wave(self) -> None:
        sources = _vendored_sources()

        assert [name for name in sources if "_pattern_process" in name] == []
        for module in PATTERN_MODULES:
            assert not re.search(r"\b_pattern_process", sources[module]), module

    @pytest.mark.parametrize("module", PATTERN_MODULES)
    def test_every_import_is_stdlib_or_carried(self, module: str) -> None:
        sources = _vendored_sources()
        path = Path(str(import_module(module).__file__))

        outside = [
            sorted(site.names)
            for site in import_sites(module, path)
            if not (is_stdlib(site.names) or any(sources.get(name) for name in site.names))
        ]

        assert outside == []

    @pytest.mark.parametrize("module", PATTERN_MODULES)
    def test_it_runs_at_the_interpreter_floor(self, module: str) -> None:
        source = _vendored_sources()[module]

        assert parses_at_the_floor(source)
        assert post_floor_names(source) == set()
