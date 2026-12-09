"""Tests for the reset helpers of tests/e2e/scripts/lib.sh over a curl stub."""

import json
from pathlib import Path

import pytest

from tests.scripts.script_support import Repo, Stubs, copy_from_clone, run, stub_env

SCRIPT = "tests/e2e/scripts/lib.sh"
KEPT_SCOPE = ["entities", "blocks", "executions", "artifacts", "environments", "profiles"]


@pytest.fixture
def tree(tmp_path: Path) -> tuple[Repo, Stubs]:
    repo = Repo(tmp_path / "repo")
    copy_from_clone(repo, SCRIPT)
    stubs = Stubs(tmp_path / "stubs")
    stubs.tool("curl")
    return repo, stubs


def reset_body(stubs: Stubs) -> dict[str, object]:
    """The body of the one admin reset call."""
    (call,) = [c for c in stubs.calls("curl") if any(a.endswith("/admin/reset") for a in c.args)]
    body: dict[str, object] = json.loads(call.args[call.args.index("-d") + 1])
    return body


def call_helper(repo: Repo, stubs: Stubs, tmp_path: Path, helper: str) -> int:
    command = ["bash", "-c", f'source "{repo.root / SCRIPT}" && {helper}']
    return run(repo, command, stub_env(tmp_path, stubs)).code


class TestResetAll:
    """REQ-5.2.6.3: _reset_all clears the Functions library with the rest of its scope."""

    def test_reset_all_keeps_its_scope(self, tree: tuple[Repo, Stubs], tmp_path: Path) -> None:
        repo, stubs = tree

        assert call_helper(repo, stubs, tmp_path, "_reset_all") == 0

        body = reset_body(stubs)
        assert body["confirm"] is True
        assert isinstance(body["scope"], list)
        assert set(KEPT_SCOPE) <= set(body["scope"])

    def test_reset_all_names_functions(self, tree: tuple[Repo, Stubs], tmp_path: Path) -> None:
        repo, stubs = tree

        assert call_helper(repo, stubs, tmp_path, "_reset_all") == 0

        scope = reset_body(stubs)["scope"]
        assert isinstance(scope, list)
        assert "functions" in scope

    def test_reset_sends_the_default_scope(self, tree: tuple[Repo, Stubs], tmp_path: Path) -> None:
        repo, stubs = tree

        assert call_helper(repo, stubs, tmp_path, "_reset") == 0

        assert reset_body(stubs) == {"confirm": True}
