"""Tests for tests/e2e/scripts/reset.sh over a curl stub that records each call."""

import json
from pathlib import Path

import pytest

from tests.scripts.script_support import CLONE, Repo, Stubs, copy_from_clone, run, stub_env

SCRIPT = "tests/e2e/scripts/reset.sh"
KEPT_SCOPE = [
    "entities",
    "blocks",
    "executions",
    "artifacts",
    "testdata",
    "mcp",
    "environments",
    "profiles",
]


@pytest.fixture
def tree(tmp_path: Path) -> tuple[Repo, Stubs]:
    repo = Repo(tmp_path / "repo")
    copy_from_clone(repo, SCRIPT)
    stubs = Stubs(tmp_path / "stubs")
    stubs.tool("curl")
    return repo, stubs


def reset_scope(stubs: Stubs) -> list[str]:
    """The scope the one admin reset call sends."""
    (call,) = [c for c in stubs.calls("curl") if any(a.endswith("/admin/reset") for a in c.args)]
    body = json.loads(call.args[call.args.index("-d") + 1])
    assert body["confirm"] is True
    return list(body["scope"])


class TestResetScope:
    """REQ-5.2.6.3: the E2E reset clears the Functions library with the rest of its scope."""

    def test_the_reset_runs_and_reports(self, tree: tuple[Repo, Stubs], tmp_path: Path) -> None:
        repo, stubs = tree

        done = run(repo, ["bash", str(repo.root / SCRIPT)], stub_env(tmp_path, stubs))

        assert done.code == 0, done.lines
        assert done.lines == ["Data reset complete"]
        assert set(KEPT_SCOPE) <= set(reset_scope(stubs))

    def test_the_scope_names_functions(self, tree: tuple[Repo, Stubs], tmp_path: Path) -> None:
        repo, stubs = tree

        done = run(repo, ["bash", str(repo.root / SCRIPT)], stub_env(tmp_path, stubs))

        assert done.code == 0, done.lines
        assert "functions" in reset_scope(stubs)

    def test_the_header_does_not_say_functions_stay(self) -> None:
        header = (CLONE / SCRIPT).read_text(encoding="utf-8").splitlines()[1]
        assert header.startswith("# ")

        kept = [part for part in header.split(". ") if " stay" in part]

        assert kept, header
        assert ["Functions" in part for part in kept] == [False] * len(kept)
