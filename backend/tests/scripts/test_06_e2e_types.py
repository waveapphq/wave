"""Tests for scripts/gate/06-e2e-types.sh: the tests/e2e checks in wave-ci."""

from pathlib import Path

import pytest

from tests.scripts.gate_support import (
    BAD_OPTION,
    FAILED_BUILD,
    IN_CONTAINER,
    ContainerContract,
    GateContract,
    GateRun,
    copy_gate,
    copy_ignores,
    failed_reason,
    gate_path,
    node_check,
)
from tests.scripts.image_support import NO_FETCH, store_podman
from tests.scripts.script_support import Repo, Stubs, refuse_shared_temp, run, stub_env

NUMBER = 6
SCRIPT = gate_path(NUMBER)


@pytest.fixture
def repo(tmp_path: Path) -> Repo:
    tree = Repo(tmp_path / "repo")
    copy_ignores(tree)
    copy_gate(tree, NUMBER)
    (tree.root / "tests" / "e2e" / "node_modules").mkdir(parents=True)
    tree.write("tests/e2e/package.json", ['{"name": "e2e"}'])
    return tree


@pytest.fixture
def stubs(tmp_path: Path) -> Stubs:
    tools = Stubs(tmp_path / "stubs")
    tools.podman()
    tools.node_tools()
    return tools


def e2e_types(repo: Repo, stubs: Stubs, tmp_path: Path, *args: str, **extra: str) -> GateRun:
    refuse_shared_temp(repo, SCRIPT)
    env = stub_env(tmp_path, stubs, **extra)
    return GateRun(run(repo, [str(repo.root / SCRIPT), *args], env, timeout=50), repo, stubs)


@pytest.fixture
def passing(repo: Repo, stubs: Stubs, tmp_path: Path) -> GateRun:
    return e2e_types(repo, stubs, tmp_path)


@pytest.fixture
def failing(repo: Repo, stubs: Stubs, tmp_path: Path) -> GateRun:
    return e2e_types(repo, stubs, tmp_path, STUB_FAIL="e2e-typescript")


@pytest.fixture
def usage_error(repo: Repo, stubs: Stubs, tmp_path: Path) -> GateRun:
    return e2e_types(repo, stubs, tmp_path, BAD_OPTION)


@pytest.fixture
def inside(repo: Repo, stubs: Stubs, tmp_path: Path) -> GateRun:
    return e2e_types(repo, stubs, tmp_path, **{IN_CONTAINER: "1"})


@pytest.fixture
def missing_image(repo: Repo, stubs: Stubs, tmp_path: Path) -> GateRun:
    store_podman(stubs)
    return e2e_types(repo, stubs, tmp_path, **NO_FETCH)


@pytest.fixture
def failed_build(repo: Repo, stubs: Stubs, tmp_path: Path) -> GateRun:
    store_podman(stubs)
    return e2e_types(repo, stubs, tmp_path, **FAILED_BUILD)


class TestResultAndLog(GateContract):
    NUMBER = NUMBER


class TestWhereItRuns(ContainerContract):
    NUMBER = NUMBER

    def test_inside_the_container_the_type_check_runs_directly(self, inside: GateRun) -> None:
        assert len(node_check(inside.stubs, inside.repo, "e2e-typescript")) == 1


class TestTheTypeCheck:
    """The type check runs once, in tests/e2e, through its package script."""

    def test_it_uses_the_e2e_package_script(self, passing: GateRun) -> None:
        (call,) = node_check(passing.stubs, passing.repo, "e2e-typescript")

        assert Path(call.cwd) == passing.repo.root / "tests" / "e2e"
        assert call.tool == "npm"
        assert "type-check" in call.args

    def test_the_frontend_type_check_does_not_run(self, passing: GateRun) -> None:
        assert node_check(passing.stubs, passing.repo, "typescript") == []


# Stub key -> (npm script, name in the failed line).
TOOLS = {
    "e2e-typescript": ("type-check", "E2E type check"),
    "e2e-specs": ("check:specs", "E2E spec selection"),
    "e2e-eslint": ("lint", "E2E lint"),
}
ADDED = ["e2e-specs", "e2e-eslint"]


class TestTheSpecCheckAndTheLint:
    """The spec check and the lint of tests/e2e run through its package scripts."""

    @pytest.mark.parametrize("key", ADDED)
    def test_each_runs_once_in_tests_e2e(self, passing: GateRun, key: str) -> None:
        assert len(node_check(passing.stubs, passing.repo, "e2e-typescript")) == 1
        calls = node_check(passing.stubs, passing.repo, key)

        assert len(calls) == 1
        assert Path(calls[0].cwd) == passing.repo.root / "tests" / "e2e"
        assert calls[0].tool == "npm"
        assert TOOLS[key][0] in calls[0].args

    @pytest.mark.parametrize("key", ADDED)
    def test_inside_the_container_each_runs_directly(self, inside: GateRun, key: str) -> None:
        assert len(node_check(inside.stubs, inside.repo, "e2e-typescript")) == 1

        assert len(node_check(inside.stubs, inside.repo, key)) == 1

    @pytest.mark.parametrize("key", ADDED)
    def test_a_failure_is_named(self, repo: Repo, stubs: Stubs, tmp_path: Path, key: str) -> None:
        failed = e2e_types(repo, stubs, tmp_path, STUB_FAIL=key)

        assert failed_reason(failed.result, NUMBER) == TOOLS[key][1]
        assert failed.result.code == 1

    def test_a_failed_type_check_is_named_alone(self, failing: GateRun) -> None:
        assert failed_reason(failing.result, NUMBER) == "E2E type check"

    def test_every_failed_check_is_named(self, repo: Repo, stubs: Stubs, tmp_path: Path) -> None:
        failed = e2e_types(repo, stubs, tmp_path, STUB_FAIL=",".join(TOOLS))
        assert failed.result.code == 1

        named = failed_reason(failed.result, NUMBER).split(", ")

        assert sorted(named) == ["E2E lint", "E2E spec selection", "E2E type check"]

    @pytest.mark.parametrize("key", ADDED)
    def test_each_runs_after_a_failed_type_check(self, failing: GateRun, key: str) -> None:
        assert failing.result.code == 1

        assert len(node_check(failing.stubs, failing.repo, key)) == 1
