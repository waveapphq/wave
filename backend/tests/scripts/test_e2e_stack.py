"""Tests for scripts/e2e/e2e-stack.sh with stub podman, docker-compose and wheel fetch."""

from dataclasses import dataclass
from pathlib import Path

import pytest

from tests.scripts.script_support import (
    Repo,
    Run,
    Stubs,
    copy_from_clone,
    refuse_shared_temp,
    run,
    stub_env,
)

SCRIPT = "scripts/e2e/e2e-stack.sh"
FETCH = "scripts/lib/fetch-remote-wheels.sh"
COMPOSE = "docker-compose"
FETCH_MESSAGE = "Download failed after 4 tries: fixwheel-1.0.0-py3-none-any.whl (timed out)"
NOT_STARTED = "❌ The remote host wheels could not be fetched; the stack was not started."
UPS = [
    ["up"],
    ["up", "--wait"],
    ["up", "postgres"],
    ["up", "--wait", "sshd", "http-echo"],
]
# A bash stub, so a call through bash works as a direct one does.
FETCH_STUB = [
    "#!/bin/bash",
    f'echo \'{{"tool": "{FETCH}", "args": [], "cwd": "", "env": {{}}}}\' >> "$STUB_LOG"',
    'if [ "${FETCH_EXIT:-0}" != 0 ]; then',
    f"  echo '{FETCH_MESSAGE}' >&2",
    "fi",
    'exit "${FETCH_EXIT:-0}"',
]


@dataclass
class Stack:
    """A tree with the script and stub tools."""

    repo: Repo
    stubs: Stubs
    tmp_path: Path

    def run(self, *args: str, **extra: str) -> Run:
        refuse_shared_temp(self.repo, SCRIPT)
        env = stub_env(self.tmp_path, self.stubs, **extra)
        return run(self.repo, [str(self.repo.root / SCRIPT), *args], env)

    def compose(self) -> list[list[str]]:
        """The command and its arguments of every compose call, in order."""
        return [call.args[4:] for call in self.stubs.calls(COMPOSE)]

    def order(self) -> list[str]:
        """The wheel fetches and the compose commands, in order."""
        return [
            "fetch" if call.tool == FETCH else call.args[4]
            for call in self.stubs.calls()
            if call.tool in (FETCH, COMPOSE)
        ]


@pytest.fixture
def stack(tmp_path: Path) -> Stack:
    repo = Repo(tmp_path / "repo")
    copy_from_clone(repo, SCRIPT)
    repo.write(FETCH, FETCH_STUB)
    (repo.root / FETCH).chmod(0o755)
    stubs = Stubs(tmp_path / "stubs")
    stubs.tool("podman")
    stubs.tool(COMPOSE)
    return Stack(repo, stubs, tmp_path)


class TestWheels:
    """The remote host wheels are in place before any container starts."""

    @pytest.mark.parametrize("args", UPS, ids=" ".join)
    def test_up_fetches_the_wheels_before_compose_up(self, stack: Stack, args: list[str]) -> None:
        result = stack.run(*args)

        assert result.code == 0, result.lines
        services = [arg for arg in args[1:] if arg != "--wait"]
        assert stack.compose() == [["up", "-d", *services]]
        assert stack.order() == ["fetch", "up"]
        assert NOT_STARTED not in result.lines

    @pytest.mark.parametrize("command", ["build", "down", "status"])
    def test_the_other_commands_fetch_nothing(self, stack: Stack, command: str) -> None:
        result = stack.run(command)

        assert result.code == 0, result.lines
        assert stack.stubs.calls(FETCH) == []


class TestFailedFetch:
    """A fetch that fails stops up before any container starts."""

    # 127: the fetch script finds no python3.
    @pytest.mark.parametrize("code", ["1", "127"])
    @pytest.mark.parametrize("args", UPS, ids=" ".join)
    def test_up_stops_and_says_so(self, stack: Stack, args: list[str], code: str) -> None:
        result = stack.run(*args, FETCH_EXIT=code)

        assert result.code == 1, result.lines
        assert result.lines[-2:] == [FETCH_MESSAGE, NOT_STARTED]
        assert stack.order() == ["fetch"]
