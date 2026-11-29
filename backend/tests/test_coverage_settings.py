"""The coverage settings of pyproject.toml: branches count, and an untested one fails the gate."""

import os
import subprocess
import sys
import tomllib
from pathlib import Path

PYPROJECT = Path(__file__).resolve().parents[1] / "pyproject.toml"

# One `if` with no else: line coverage is full as soon as the argument is true.
MODULE = """\
def describe(value):
    text = "some"
    if value:
        text = "many"
    return text
"""


def _run_settings() -> dict[str, object]:
    settings = tomllib.loads(PYPROJECT.read_text(encoding="utf-8"))
    return dict(settings["tool"]["coverage"]["run"])


def test_coverage_settings_measure_branches() -> None:
    settings = _run_settings()
    assert settings["source"] == ["wavecore"]
    assert settings.get("branch") is True


def test_coverage_settings_name_no_core() -> None:
    settings = _run_settings()
    assert settings["parallel"] is True
    assert "core" not in settings


def _report(project: Path, calls: str) -> subprocess.CompletedProcess[str]:
    """Measure a small project under this repo's settings and run the gate's coverage check."""
    (project / "pyproject.toml").write_bytes(PYPROJECT.read_bytes())
    package = project / "wavecore"
    package.mkdir()
    (package / "__init__.py").write_text("", encoding="utf-8")
    (package / "choice.py").write_text(MODULE, encoding="utf-8")
    (project / "main.py").write_text(
        f"from wavecore.choice import describe\n\n{calls}\n", encoding="utf-8"
    )
    env = {
        key: value
        for key, value in os.environ.items()
        if not key.startswith(("COV_CORE_", "COVERAGE_"))
    }

    def coverage(*arguments: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [sys.executable, "-m", "coverage", *arguments],
            cwd=project,
            env=env,
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )

    for step in (("run", "main.py"), ("combine",)):
        done = coverage(*step)
        assert done.returncode == 0, done.stdout + done.stderr
    report = coverage("report", "--precision=2", "--show-missing", "--fail-under=100")
    assert "wavecore/choice.py" in report.stdout, report.stdout + report.stderr
    return report


def test_a_project_with_every_branch_tested_passes_the_gate(tmp_path: Path) -> None:
    report = _report(tmp_path, "describe(True)\ndescribe(False)")
    assert report.returncode == 0, report.stdout


def test_an_untested_branch_fails_the_gate(tmp_path: Path) -> None:
    report = _report(tmp_path, "describe(True)")
    assert report.returncode == 2, report.stdout
    assert "3->5" in report.stdout
