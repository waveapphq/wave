"""Tests for scripts/gate/14-codeql-exclusions.sh: it runs the CodeQL exclusions check."""

from collections.abc import Iterator
from pathlib import Path

import pytest

from tests.scripts.exclusions_support import (
    CODEQL_LIST,
    SONAR_LIST,
    FakeServices,
    codeql_alert,
    codeql_list,
    cql_id,
    sonar_list,
    start_services,
)
from tests.scripts.gate_support import (
    BAD_OPTION,
    GateContract,
    GateRun,
    copy_gate,
    copy_ignores,
    gate_path,
    passed_line,
    result_lines,
)
from tests.scripts.script_support import Repo, Stubs, refuse_shared_temp, run, stub_env

NUMBER = 14
SCRIPT = gate_path(NUMBER)
CHECK = "scripts/lib/check-exclusions.py"
FLAG = "--codeql"


@pytest.fixture
def repo(tmp_path: Path) -> Repo:
    tree = Repo(tmp_path / "repo")
    copy_ignores(tree)
    copy_gate(tree, NUMBER)
    tree.write("README.md", ["# Test tree"])
    tree.commit()
    return tree


@pytest.fixture
def stubs(tmp_path: Path, repo: Repo) -> Stubs:
    tools = Stubs(tmp_path / "stubs")
    tools.script(repo, CHECK, key="exclusions")
    return tools


def exclusions(repo: Repo, stubs: Stubs, tmp_path: Path, *args: str, **extra: str) -> GateRun:
    refuse_shared_temp(repo, SCRIPT)
    env = stub_env(tmp_path, stubs, **extra)
    return GateRun(run(repo, [str(repo.root / SCRIPT), *args], env), repo, stubs)


@pytest.fixture
def passing(repo: Repo, stubs: Stubs, tmp_path: Path) -> GateRun:
    return exclusions(repo, stubs, tmp_path)


@pytest.fixture
def failing(repo: Repo, stubs: Stubs, tmp_path: Path) -> GateRun:
    return exclusions(repo, stubs, tmp_path, STUB_FAIL="exclusions")


@pytest.fixture
def usage_error(repo: Repo, stubs: Stubs, tmp_path: Path) -> GateRun:
    return exclusions(repo, stubs, tmp_path, BAD_OPTION)


class TestResultAndLog(GateContract):
    NUMBER = NUMBER


class TestTheCheck:
    """The script runs the exclusions check once, for CodeQL only, from the clone root."""

    def test_the_check_runs_once(self, passing: GateRun) -> None:
        assert len(passing.stubs.calls(CHECK)) == 1, passing.stubs.calls()

    def test_the_check_reads_codeql(self, passing: GateRun) -> None:
        (call,) = passing.stubs.calls(CHECK)

        assert call.args == [FLAG]

    def test_the_check_runs_from_the_clone_root(self, passing: GateRun) -> None:
        (call,) = passing.stubs.calls(CHECK)

        assert Path(call.cwd) == passing.repo.root

    def test_a_usage_error_runs_no_check(self, usage_error: GateRun) -> None:
        assert usage_error.stubs.calls(CHECK) == []


LOG_RULE = "py/clear-text-logging-sensitive-data"
LOGS_FILE = "backend/wavecore/logs.py"
OPEN_UNLISTED = (
    "Alert 41 (py/path-injection) is open on refs/heads/master and no entry lists it."
    " Fix the code, or dismiss the alert and add it to an entry in tests/exclusions/codeql.md."
)


@pytest.fixture
def services() -> Iterator[FakeServices]:
    fake, server = start_services()
    yield fake
    server.shutdown()
    server.server_close()


@pytest.fixture
def checked_repo(tmp_path: Path) -> Repo:
    """The gate with the real check: one entry listing dismissed alert 1, carried once."""
    tree = Repo(tmp_path / "checked")
    copy_ignores(tree)
    copy_gate(tree, NUMBER)
    entry = cql_id("TEST-001")
    tree.write(LOGS_FILE, [f"# CodeQL exclusion: {entry}", "logger.info('saved %s', name)"])
    tree.write(CODEQL_LIST, codeql_list([(entry, "1")]))
    tree.write(SONAR_LIST, sonar_list([]))
    tree.commit()
    return tree


def checked_run(repo: Repo, services: FakeServices, tmp_path: Path) -> GateRun:
    tools = Stubs(tmp_path / "checked-stubs")
    env = stub_env(tmp_path, tools, GH_TOKEN="test-token", WAVE_EXCLUSIONS_GITHUB_URL=services.url)
    return GateRun(run(repo, [str(repo.root / SCRIPT)], env), repo, tools)


class TestOpenAlerts:
    """The gate fails when the check finds an open alert that no entry lists."""

    def test_no_open_alert_outside_the_list_passes(
        self, checked_repo: Repo, services: FakeServices, tmp_path: Path
    ) -> None:
        services.alerts = {
            "refs/heads/master": [codeql_alert(1, "dismissed", LOG_RULE, LOGS_FILE, 2)]
        }

        gate = checked_run(checked_repo, services, tmp_path)

        assert gate.result.code == 0, gate.result.lines
        assert result_lines(gate.result, NUMBER) == [passed_line(NUMBER)]

    def test_an_unlisted_open_alert_fails_the_gate(
        self, checked_repo: Repo, services: FakeServices, tmp_path: Path
    ) -> None:
        services.alerts = {
            "refs/heads/master": [
                codeql_alert(1, "dismissed", LOG_RULE, LOGS_FILE, 2),
                codeql_alert(41, "open", "py/path-injection", LOGS_FILE, 2),
            ]
        }

        gate = checked_run(checked_repo, services, tmp_path)

        assert "open" in {r.query.get("state") for r in services.requests}
        assert result_lines(gate.result, NUMBER) == [
            "14 CodeQL exclusions: failed (the exclusions check found problems, exit 1)"
        ], gate.result.lines
        assert gate.result.code == 1
        assert OPEN_UNLISTED in gate.result.lines
        assert "CodeQL exclusions: 1 mismatch on refs/heads/master." in gate.result.lines
