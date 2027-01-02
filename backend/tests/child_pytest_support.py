"""A pytest run in a child process, for what a run leaves in its own output."""

import os
import subprocess
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]


def run_child_pytest(
    *arguments: str, plugin_folder: Path | None = None, timeout: float = 110
) -> subprocess.CompletedProcess[str]:
    """Run pytest from the backend folder; ``plugin_folder`` is where a ``-p`` plugin sits."""
    env = {
        key: value
        for key, value in os.environ.items()
        if not key.startswith(("COV_CORE_", "COVERAGE_", "PYTEST_", "PYTHONWARNINGS"))
    }
    if plugin_folder is not None:
        env["PYTHONPATH"] = str(plugin_folder)
    return subprocess.run(
        [sys.executable, "-m", "pytest", *arguments, "-p", "no:cacheprovider", "-p", "no:xdist"],
        cwd=BACKEND,
        env=env,
        capture_output=True,
        text=True,
        timeout=timeout,
        check=False,
    )
