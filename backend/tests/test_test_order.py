"""Tests that share process state pass one after the other, run in a child pytest."""

import os
import subprocess
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]

PASSWORD_FILE = "tests/api/test_system_password_strength_endpoint.py"
DASHBOARD_FILE = "tests/api/test_dashboard_endpoints.py"


def _run(*arguments: str) -> subprocess.CompletedProcess[str]:
    env = {
        key: value
        for key, value in os.environ.items()
        if not key.startswith(("COV_CORE_", "COVERAGE_", "PYTEST_"))
    }
    return subprocess.run(
        ["poetry", "run", "pytest", *arguments, "-p", "no:cacheprovider", "-p", "no:xdist"],
        cwd=BACKEND,
        env=env,
        capture_output=True,
        text=True,
        timeout=55,
        check=False,
    )


def _assert_all_passed(run: subprocess.CompletedProcess[str], count: int) -> None:
    assert run.returncode == 0, run.stdout + run.stderr
    assert f" {count} passed" in f" {run.stdout.splitlines()[-1].strip('= ')}", run.stdout


def test_the_dashboard_counts_runs_after_the_execution_record_tests() -> None:
    run = _run(
        "tests/api/test_execution_service.py",
        f"{DASHBOARD_FILE}::TestDashboardMetricsSection::test_metrics_contains_execution_statistics",
        "-k",
        "test_list_execution_users_returns_unique_sorted_values"
        " or test_metrics_contains_execution_statistics",
    )
    _assert_all_passed(run, 2)


def test_a_failed_dashboard_section_is_logged_after_a_log_level_change() -> None:
    run = _run(
        # Imports the app first, which sets the log levels itself.
        f"{PASSWORD_FILE}::TestScorePassword::test_the_answer_is_never_cached",
        "tests/api/test_admin_endpoints.py::TestLogLevelEndpoints::test_set_log_level_to_fatal",
        f"{DASHBOARD_FILE}::TestDashboardErrorHandling"
        "::test_each_failed_section_is_named_without_the_fault_text",
    )
    _assert_all_passed(run, 3)


def test_the_password_request_body_is_logged_after_body_logging_was_off() -> None:
    run = _run(
        "tests/api/test_request_response_logging_middleware.py"
        "::TestFilteringAndConfiguration::test_can_disable_request_body_logging",
        f"{PASSWORD_FILE}::TestNothingIsLogged::test_the_password_never_reaches_the_log",
    )
    _assert_all_passed(run, 3)
