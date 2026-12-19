"""Tests for scripts/e2e/e2e-stack.sh with stub podman, docker-compose and wheel fetch."""

import re
import subprocess
from dataclasses import dataclass
from pathlib import Path

import pytest

from tests.scripts.image_support import (
    SERVICES,
    builds,
    built_tag,
    compose_image_variables,
    copy_image_scripts,
    copy_service_inputs,
    image_changes,
    image_names,
    store_podman,
)
from tests.scripts.script_support import (
    CLONE,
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
    copy_image_scripts(repo)
    copy_service_inputs(repo)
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


def variable_of(service: str) -> str:
    return "WAVE_E2E_IMAGE_" + service.upper().replace("-", "_")


def start(stack: Stack, *args: str, **extra: str) -> subprocess.Popen[str]:
    env = stub_env(stack.tmp_path, stack.stubs, **extra)
    return subprocess.Popen(
        [str(stack.repo.root / SCRIPT), *args],
        cwd=stack.repo.root,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )


class TestServiceImages:
    """Each service image is named by its inputs and built only when that name is missing."""

    def test_build_makes_each_missing_image_under_the_tree_name(self, stack: Stack) -> None:
        store_podman(stack.stubs)

        result = stack.run("build")

        assert result.code == 0, result.lines
        assert [built_tag(call) for call in builds(stack.stubs)] == image_names(stack.repo.root)[2:]

    def test_two_builds_at_once_build_each_image_once(self, stack: Stack) -> None:
        store_podman(stack.stubs)

        callers = [start(stack, "build", STUB_BUILD_SECONDS="0.1") for _ in range(2)]
        outputs = [caller.communicate(timeout=60)[0] for caller in callers]

        assert [caller.returncode for caller in callers] == [0, 0], outputs
        tags = sorted(built_tag(call) for call in builds(stack.stubs))
        assert tags == sorted(image_names(stack.repo.root)[2:])

    def test_a_third_build_builds_nothing(self, stack: Stack) -> None:
        store_podman(stack.stubs)
        stack.run("build")
        stack.run("build")

        result = stack.run("build")

        assert result.code == 0, result.lines
        assert len(builds(stack.stubs)) == len(SERVICES)
        assert image_changes(stack.stubs) == []

    def test_up_builds_the_missing_images_before_compose_up(self, stack: Stack) -> None:
        store_podman(stack.stubs)

        result = stack.run("up")

        assert result.code == 0, result.lines
        order = [
            c.tool for c in stack.stubs.calls() if c.tool == COMPOSE or c.args[:1] == ["build"]
        ]
        assert order == ["podman"] * len(SERVICES) + [COMPOSE]

    def test_compose_gets_every_service_image_name(self, stack: Stack) -> None:
        names = image_names(stack.repo.root)[2:]

        stack.run("up")

        (call,) = stack.stubs.calls(COMPOSE)
        pairs = zip(SERVICES, names, strict=True)
        expected = {variable_of(service): name for service, name in pairs}
        assert {k: v for k, v in call.env.items() if k in expected} == expected


class TestComposeImages:
    """Every compose service runs an image the stack names; none has a fixed name."""

    def test_every_image_line_reads_a_required_stack_variable(self) -> None:
        text = (CLONE / "tests/e2e/services/compose.yaml").read_text(encoding="utf-8")
        lines = [line.strip() for line in text.splitlines() if line.strip().startswith("image:")]
        known = {variable_of(service) for service in SERVICES}

        assert len(lines) == 27
        for line in lines:
            assert re.fullmatch(r"image: \$\{(WAVE_E2E_IMAGE_[A-Z0-9_]+):\?[^}]+\}", line), line
        assert set(compose_image_variables(text)) == known
