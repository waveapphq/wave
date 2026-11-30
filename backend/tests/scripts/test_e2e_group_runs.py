"""Tests for scripts/e2e/e2e-functional.sh, e2e-integration.sh and e2e-visual.sh."""

import os
from dataclasses import dataclass
from pathlib import Path

import pytest

from tests.scripts.gate_support import gate_path
from tests.scripts.script_support import Repo, Run, Stubs, copy_from_clone, run, stub_env

GATE = gate_path(15)
GROUPS = ["functional", "integration", "visual"]

# Prints its group and the process that started it, then exits as asked.
GATE_BODY = """
print("gate 15: " + " ".join(ARGS))
print(f"started by {os.getppid()}")
print("gate 15: an error line", file=sys.stderr)
sys.exit(int(os.environ.get("STUB_GATE_EXIT", "0")))
"""


def script_of(group: str) -> str:
    """The group script's path relative to the clone root."""
    return f"scripts/e2e/e2e-{group}.sh"


@dataclass
class Tree:
    """A small tree with the three scripts and a stub of the gate script."""

    repo: Repo
    stubs: Stubs
    tmp_path: Path

    def run(self, group: str, *args: str, **extra: str) -> Run:
        return self.run_as(str(self.repo.root / script_of(group)), self.repo.root, *args, **extra)

    def run_as(self, command: str, cwd: Path, *args: str, **extra: str) -> Run:
        env = stub_env(self.tmp_path, self.stubs, **extra)
        return run(self.repo, [command, *args], env, cwd=cwd)

    def gate_calls(self) -> list[list[str]]:
        return [call.args for call in self.stubs.calls(GATE)]


@pytest.fixture
def tree(tmp_path: Path) -> Tree:
    repo = Repo(tmp_path / "repo")
    for group in GROUPS:
        copy_from_clone(repo, script_of(group))
    stubs = Stubs(tmp_path / "stubs")
    stubs.script(repo, GATE, GATE_BODY)
    return Tree(repo, stubs, tmp_path)


@pytest.mark.parametrize("group", GROUPS)
class TestGroupScript:
    """Each script runs gate 15 with its own group name and nothing else."""

    def test_it_calls_the_gate_once_with_exactly_its_group(self, tree: Tree, group: str) -> None:
        result = tree.run(group)

        assert result.code == 0, result.lines
        assert tree.gate_calls() == [[group]]

    @pytest.mark.parametrize("code", [0, 1, 2])
    def test_it_passes_the_exit_code_on(self, tree: Tree, group: str, code: int) -> None:
        result = tree.run(group, STUB_GATE_EXIT=str(code))

        assert result.code == code, result.lines
        assert tree.gate_calls() == [[group]]

    def test_it_prints_the_output_of_the_gate(self, tree: Tree, group: str) -> None:
        result = tree.run(group)

        assert f"gate 15: {group}" in result.lines
        assert "gate 15: an error line" in result.lines

    def test_the_gate_takes_the_place_of_the_script(self, tree: Tree, group: str) -> None:
        result = tree.run(group)

        assert f"started by {os.getpid()}" in result.lines

    @pytest.mark.parametrize("folder", ["elsewhere", "repo/scripts", "repo/tests/e2e"])
    def test_it_works_from_any_folder(self, tree: Tree, group: str, folder: str) -> None:
        cwd = tree.tmp_path / folder
        cwd.mkdir(parents=True, exist_ok=True)

        result = tree.run_as(str(tree.repo.root / script_of(group)), cwd)

        assert result.code == 0, result.lines
        assert tree.gate_calls() == [[group]]

    @pytest.mark.parametrize(
        ("folder", "prefix"),
        [(".", "./scripts/e2e"), ("scripts/e2e", "."), ("backend", "../scripts/e2e")],
    )
    def test_it_works_by_a_relative_path(
        self, tree: Tree, group: str, folder: str, prefix: str
    ) -> None:
        cwd = tree.repo.root / folder
        cwd.mkdir(parents=True, exist_ok=True)

        result = tree.run_as(f"{prefix}/e2e-{group}.sh", cwd)

        assert result.code == 0, result.lines
        assert tree.gate_calls() == [[group]]

    @pytest.mark.parametrize(
        "args",
        [
            ["--help"],
            ["full"],
            ["functional"],
            ["visual/lists/v-list-01.spec.ts"],
            ["a", "b"],
            [""],
        ],
        ids=["option", "full", "group", "spec", "two", "empty"],
    )
    def test_an_argument_is_a_usage_error(self, tree: Tree, group: str, args: list[str]) -> None:
        result = tree.run(group, *args)

        assert result.code == 2, result.lines
        usage = [line for line in result.lines if line.startswith("Usage: ")]
        assert len(usage) == 1, result.lines
        assert f"/e2e-{group}.sh" in usage[0]
        assert tree.gate_calls() == []
