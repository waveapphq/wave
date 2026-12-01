"""The workbench tests leave no run coroutine unawaited, run in a child pytest."""

from pathlib import Path

import pytest

from tests.child_pytest_support import run_child_pytest

pytestmark = pytest.mark.timeout(120)

FILES = (
    "tests/api/services/workbench/test_declared_type_wiring.py",
    "tests/api/services/workbench/test_ssh_registry_wiring.py",
    "tests/api/test_workbench_run_adhoc.py",
    "tests/api/test_workbench_service.py",
    "tests/workbench/test_ownership_run_state.py",
)

# A dropped coroutine warns only when it is collected.
COLLECTOR = """
import gc

import pytest


def pytest_collection_finish():
    gc.collect()
    gc.freeze()


@pytest.hookimpl(trylast=True)
def pytest_runtest_teardown():
    gc.collect()


def pytest_sessionfinish():
    gc.collect()
"""


def test_no_run_coroutine_is_left_unawaited(tmp_path: Path) -> None:
    (tmp_path / "collect_after_each_test.py").write_text(COLLECTOR, encoding="utf-8")

    run = run_child_pytest(*FILES, "-p", "collect_after_each_test", plugin_folder=tmp_path)

    output = run.stdout + run.stderr
    assert run.returncode == 0, output
    assert "never awaited" not in output, output
