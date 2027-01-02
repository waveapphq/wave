"""Tests for scripts/gate/08-backend-tests.sh with stub tools: tests, coverage, progress and log."""

import shutil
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
    gate_path,
    log_paths,
)
from tests.scripts.image_support import NO_FETCH, ci_image, store_podman
from tests.scripts.script_support import (
    Repo,
    Run,
    Stubs,
    copy_from_clone,
    file_lines,
    refuse_shared_temp,
    run,
    stub_env,
    terminated,
)

NUMBER = 8
SCRIPT = gate_path(NUMBER)
COVERAGE = "scripts/lib/run-coverage-backend.sh"
SONAR_ENV = "scripts/lib/sonar-env.sh"
CONTAINER_PATH = "/workspace/backend"

# Prints pytest progress, then writes coverage.xml with container paths.
RUN_COVERAGE = f"""
lines = [
    "tests/api/test_a.py ........ [ 25%]",
    "tests/api/test_b.py ........ [ 50%]",
    "tests/core/test_c.py ........ [ 75%]",
    "tests/core/test_d.py ........ [100%]",
]
for line in lines:
    print(line, flush=True)
root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
with open(os.path.join(root, "backend", "coverage.xml"), "w", encoding="utf-8") as handle:
    handle.write(
        '<?xml version="1.0" ?>\\n<coverage><sources><source>{CONTAINER_PATH}/wavecore</source>'
        '</sources><packages><package name="wavecore"><classes>'
        '<class filename="{CONTAINER_PATH}/wavecore/app.py"/></classes></package></packages>'
        "</coverage>\\n"
    )
sys.exit(1 if "pytest" in FAIL else 0)
"""

STUB_PROGRESS = {f"Progress: {n}%" for n in (0, 25, 50, 75, 100)}

# The other gate scripts this one must not run.
HELPERS = {
    gate_path(1): "branch",
    gate_path(2): "text",
    gate_path(3): "orphans",
    gate_path(4): "static",
    gate_path(10): "sonar",
}


@pytest.fixture
def repo(tmp_path: Path) -> Repo:
    tree = Repo(tmp_path / "repo")
    copy_ignores(tree)
    copy_gate(tree, NUMBER)
    (tree.root / "backend" / "wavecore").mkdir(parents=True)
    return tree


@pytest.fixture
def stubs(tmp_path: Path, repo: Repo) -> Stubs:
    tools = Stubs(tmp_path / "stubs")
    tools.podman()
    tools.poetry()
    tools.tool("sonar-scanner")
    for rel, key in HELPERS.items():
        tools.script(repo, rel, key=key)
    tools.sourced(repo, SONAR_ENV)
    tools.script(repo, COVERAGE, RUN_COVERAGE)
    return tools


def backend_ci(repo: Repo, stubs: Stubs, tmp_path: Path, *args: str, **extra: str) -> Run:
    refuse_shared_temp(repo, SCRIPT)
    env = stub_env(tmp_path, stubs, **extra)
    return run(repo, [str(repo.root / SCRIPT), *args], env, timeout=50)


@pytest.fixture
def passing(repo: Repo, stubs: Stubs, tmp_path: Path) -> GateRun:
    return GateRun(backend_ci(repo, stubs, tmp_path), repo, stubs)


@pytest.fixture
def failing(repo: Repo, stubs: Stubs, tmp_path: Path) -> GateRun:
    return GateRun(backend_ci(repo, stubs, tmp_path, STUB_FAIL="pytest"), repo, stubs)


@pytest.fixture
def usage_error(repo: Repo, stubs: Stubs, tmp_path: Path) -> GateRun:
    return GateRun(backend_ci(repo, stubs, tmp_path, BAD_OPTION), repo, stubs)


@pytest.fixture
def inside(repo: Repo, stubs: Stubs, tmp_path: Path) -> GateRun:
    return GateRun(backend_ci(repo, stubs, tmp_path, **{IN_CONTAINER: "1"}), repo, stubs)


@pytest.fixture
def missing_image(repo: Repo, stubs: Stubs, tmp_path: Path) -> GateRun:
    store_podman(stubs)
    return GateRun(backend_ci(repo, stubs, tmp_path, **NO_FETCH), repo, stubs)


@pytest.fixture
def failed_build(repo: Repo, stubs: Stubs, tmp_path: Path) -> GateRun:
    store_podman(stubs)
    return GateRun(backend_ci(repo, stubs, tmp_path, **FAILED_BUILD), repo, stubs)


class TestResultAndLog(GateContract):
    NUMBER = NUMBER


class TestWhereItRuns(ContainerContract):
    NUMBER = NUMBER

    def test_inside_the_container_the_coverage_script_runs_directly(self, inside: GateRun) -> None:
        assert len(inside.stubs.calls(COVERAGE)) == 1, inside.stubs.calls()


class TestNoSonarQube:
    """The local backend CI runs no SonarQube scan and needs none of its prerequisites."""

    def test_passes_without_sonar_token_or_scanner(
        self, repo: Repo, stubs: Stubs, tmp_path: Path
    ) -> None:
        (stubs.bin / "sonar-scanner").unlink()

        result = backend_ci(repo, stubs, tmp_path)

        assert result.code == 0, result.lines

    def test_no_scan_runs(self, repo: Repo, stubs: Stubs, tmp_path: Path) -> None:
        result = backend_ci(repo, stubs, tmp_path, SONAR_TOKEN="test-token")

        assert result.code == 0, result.lines
        assert stubs.calls("sonar-scanner") == []
        assert stubs.calls(gate_path(10)) == []
        assert stubs.calls(SONAR_ENV) == []

    def test_passes_on_a_detached_head(self, repo: Repo, stubs: Stubs, tmp_path: Path) -> None:
        repo.commit()
        repo.detach()

        result = backend_ci(repo, stubs, tmp_path)

        assert result.code == 0, result.lines

    def test_leaves_no_coverage_marker(self, repo: Repo, stubs: Stubs, tmp_path: Path) -> None:
        backend_ci(repo, stubs, tmp_path)

        assert not (repo.root / ".ci-be-coverage-ready").exists()


class TestTestsAndCoverageOnly:
    """The tests and the coverage gate only: no branch name check and no fast checks."""

    def test_the_branch_name_check_does_not_run(
        self, repo: Repo, stubs: Stubs, tmp_path: Path
    ) -> None:
        result = backend_ci(repo, stubs, tmp_path)

        assert result.code == 0, result.lines
        assert stubs.calls(gate_path(1)) == []

    @pytest.mark.parametrize("branch", ["not-an-allowed-name", ""], ids=["bad-name", "detached"])
    def test_a_branch_name_the_check_refuses_does_not_stop_the_run(
        self, repo: Repo, stubs: Stubs, tmp_path: Path, branch: str
    ) -> None:
        repo.commit()
        if branch:
            repo.checkout(branch)
        else:
            repo.detach()

        result = backend_ci(repo, stubs, tmp_path, STUB_FAIL="branch")

        assert result.code == 0, result.lines
        assert len([c for c in stubs.calls("podman") if c.args[:1] == ["run"]]) == 1

    def test_no_fast_check_runs(self, repo: Repo, stubs: Stubs, tmp_path: Path) -> None:
        result = backend_ci(repo, stubs, tmp_path)

        assert result.code == 0, result.lines
        assert stubs.calls(gate_path(2)) == []
        assert stubs.calls(gate_path(3)) == []
        assert stubs.calls(gate_path(4)) == []
        tools = [c.args[c.args.index("run") + 1] for c in stubs.calls("poetry") if "run" in c.args]
        assert not {"mypy", "black", "ruff"} & set(tools)

    def test_the_container_runs_the_coverage_script(
        self, repo: Repo, stubs: Stubs, tmp_path: Path
    ) -> None:
        backend_ci(repo, stubs, tmp_path)

        runs = [c for c in stubs.calls("podman") if c.args[:1] == ["run"]]
        assert len(runs) == 1
        assert ci_image(repo.root) in runs[0].args
        assert len(stubs.calls(COVERAGE)) == 1

    def test_failing_tests_fail_the_run(self, repo: Repo, stubs: Stubs, tmp_path: Path) -> None:
        result = backend_ci(repo, stubs, tmp_path, STUB_FAIL="pytest")

        assert result.code == 1, result.lines


FAILURES = 70

# poetry whose pytest prints a report as pytest does, with FAILURES failing tests when it fails.
POETRY_WITH_REPORT = f"""
if ARGS[:2] != ["run", "pytest"]:
    sys.exit(0)
print("........ [100%]")
if "pytest" not in FAIL:
    print("===== 8 passed in 1.00s =====")
    sys.exit(0)
names = [f"test_case_{{number}}" for number in range({FAILURES})]
print("===== FAILURES =====")
for name in names:
    print(f"_____ {{name}} _____")
    print("tests/api/test_a.py:5: in " + name)
    print("E   AssertionError: " + name)
print("===== short test summary info =====")
for name in names:
    print("FAILED tests/api/test_a.py::" + name)
print("===== {FAILURES} failed in 1.00s =====")
sys.exit(1)
"""


class TestEveryFailureIsListed:
    """The gate runs the whole suite, past a failing test, and its report names every failure."""

    @pytest.fixture
    def real_coverage(self, repo: Repo, stubs: Stubs) -> Stubs:
        """The clone's own coverage script in the work tree, over a stub pytest."""
        copy_from_clone(repo, COVERAGE)
        refuse_shared_temp(repo, COVERAGE)
        repo.write("backend/tests/api/test_a.py", ["def test_case_0(): ..."])
        stubs.tool("poetry", POETRY_WITH_REPORT)
        return stubs

    def test_pytest_gets_no_option_that_stops_early(
        self, repo: Repo, real_coverage: Stubs, tmp_path: Path
    ) -> None:
        result = backend_ci(repo, real_coverage, tmp_path, **{IN_CONTAINER: "1"})

        assert result.code == 0, result.lines
        (call,) = [c for c in real_coverage.calls("poetry") if c.args[:2] == ["run", "pytest"]]
        stops = [a for a in call.args if a in ("-x", "--exitfirst") or a.startswith("--maxfail")]
        assert stops == [], call.line

    def test_every_failing_test_is_printed(
        self, repo: Repo, real_coverage: Stubs, tmp_path: Path
    ) -> None:
        result = backend_ci(
            repo, real_coverage, tmp_path, STUB_FAIL="pytest", **{IN_CONTAINER: "1"}
        )

        assert result.code == 1, result.lines
        assert result.has(rf"Failed \({FAILURES} tests failed, \d+s\)"), result.lines
        names = [f"test_case_{number}" for number in range(FAILURES)]
        errors = [line for line in result.lines if line.startswith("E   AssertionError: ")]
        assert errors == [f"E   AssertionError: {name}" for name in names]
        summary = [line for line in result.lines if line.startswith("FAILED ")]
        assert summary == [f"FAILED tests/api/test_a.py::{name}" for name in names]

    def test_the_coverage_script_refuses_fail_fast(
        self, repo: Repo, real_coverage: Stubs, tmp_path: Path
    ) -> None:
        script = str(repo.root / COVERAGE)

        result = run(repo, [script, "-n", "2", "--fail-fast"], stub_env(tmp_path, real_coverage))

        assert result.code == 2, result.lines
        assert result.lines == [f"Usage: {script} -n <workers>"]
        assert real_coverage.calls("poetry") == []


class TestCoveragePaths:
    """coverage.xml names the clone's backend folder after every run."""

    @pytest.mark.parametrize("fail", ["", "pytest"], ids=["green", "red"])
    def test_container_paths_are_rewritten(
        self, repo: Repo, stubs: Stubs, tmp_path: Path, fail: str
    ) -> None:
        backend_ci(repo, stubs, tmp_path, STUB_FAIL=fail)

        text = (repo.root / "backend" / "coverage.xml").read_text(encoding="utf-8")
        assert CONTAINER_PATH not in text
        assert f"{repo.root}/backend/wavecore/app.py" in text


class TestProgress:
    """pytest's own percentage as Progress lines, one each time the number changes."""

    def test_progress_lines_are_printed(self, repo: Repo, stubs: Stubs, tmp_path: Path) -> None:
        result = backend_ci(repo, stubs, tmp_path)

        assert result.code == 0, result.lines
        progress = [line for line in result.lines if line.startswith("Progress:")]
        assert progress, result.lines
        for line in progress:
            assert line in STUB_PROGRESS, line

    def test_each_percentage_shows_once_in_order(
        self, repo: Repo, stubs: Stubs, tmp_path: Path
    ) -> None:
        result = backend_ci(repo, stubs, tmp_path)

        progress = [line for line in result.lines if line.startswith("Progress:")]
        assert progress == sorted(set(progress), key=lambda line: int(line[10:-1])), progress

    def test_no_row_of_dots_reaches_the_screen(
        self, repo: Repo, stubs: Stubs, tmp_path: Path
    ) -> None:
        result = backend_ci(repo, stubs, tmp_path)

        assert not [line for line in result.lines if line.rstrip().endswith("%]")], result.lines


def logged_lines(result: Run) -> list[str]:
    """The lines of the log the run named, or none when it named no log."""
    paths = log_paths(result)
    return file_lines(Path(paths[0])) if paths else []


# A green run and a red run.
STOP_CASES = [
    {},
    {"STUB_FAIL": "pytest"},
]
STOP_IDS = ["green", "failing-tests"]

# The real pkill, then a pause, so the shell always prints its job report.
REAL_PKILL = shutil.which("pkill")
SLOW_PKILL = f"""
real = {REAL_PKILL!r}
code = subprocess.run([real, *ARGS], check=False).returncode if real else 127
time.sleep(0.3)
sys.exit(code)
"""


class TestProgressLoopStops:
    """Stopping the progress loop prints no shell job report such as a bare Terminated line."""

    @pytest.mark.parametrize("extra", STOP_CASES, ids=STOP_IDS)
    def test_no_terminated_line_is_printed_or_logged(
        self, repo: Repo, stubs: Stubs, tmp_path: Path, extra: dict[str, str]
    ) -> None:
        stubs.tool("pkill", SLOW_PKILL)

        result = backend_ci(repo, stubs, tmp_path, **extra)

        logged = logged_lines(result)
        assert terminated(result.lines + logged) == []
