"""Tests for e2e-shard-weights.mjs and generate-shard-weights.sh over written report files."""

import json
import re
import shutil
import subprocess
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest

from tests.scripts.script_support import (
    CLONE,
    Repo,
    Run,
    Stubs,
    copy_from_clone,
    read_json,
    run,
    stub_env,
)

WEIGHER = "scripts/e2e/e2e-shard-weights.mjs"
GENERATE = "scripts/e2e/generate-shard-weights.sh"
WEIGHTS = "tests/e2e/shard-weights.json"
ARTIFACTS = "ci-output/e2e-artifacts"
GROUPS = ["functional", "integration", "visual"]
START = datetime(2030, 1, 1, tzinfo=UTC)

# Every group's table of the profile that a run replaces.
PREVIOUS = {
    "functional": {"lists/filter/old-f.spec.ts": 11.0},
    "integration": {"http/tls/old-i.spec.ts": 22.0},
    "visual": {"lists/old-v.spec.ts": 33.0},
}
# The one file each group's report holds in a one-group run.
NEW = {
    "functional": "lists/sort/new-f.spec.ts",
    "integration": "ssh/login/new-i.spec.ts",
    "visual": "dashboard/new-v.spec.ts",
}


def report(*tests: tuple[str, float], status: str = "passed") -> dict[str, Any]:
    """A Playwright JSON report of (file, seconds) tests, one right after the other."""
    specs = []
    now = START
    for file, seconds in tests:
        result = {
            "status": status,
            "duration": round(seconds * 1000),
            "startTime": now.isoformat(),
        }
        specs.append({"file": file, "tests": [{"expectedStatus": "passed", "results": [result]}]})
        now += timedelta(seconds=seconds)
    total = round((now - START).total_seconds() * 1000)
    return {
        "suites": [{"specs": [], "suites": [{"specs": specs, "suites": []}]}],
        "stats": {"startTime": START.isoformat(), "duration": total},
    }


def write_report(root: Path, shard: int, group: str, data: dict[str, Any]) -> None:
    path = root / f"shard-{shard}" / f"{group}-report.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data), encoding="utf-8")


def tables(profile: dict[str, Any]) -> dict[str, Any]:
    """The per-group tables of a profile, with no table for an empty group."""
    return {key: table for key, table in profile.items() if not key.startswith("_") and table}


def named_groups(line: str) -> list[str]:
    """The groups a line names, in order."""
    return list(dict.fromkeys(re.findall(r"\b(?:functional|integration|visual)\b", line)))


@dataclass
class Weigher:
    """e2e-shard-weights.mjs over the report files a test writes into tmp_path."""

    tmp_path: Path

    @property
    def out(self) -> Path:
        return self.tmp_path / "shard-weights.json"

    @property
    def previous(self) -> Path:
        return self.tmp_path / "previous.json"

    def report(self, shard: int, group: str, *tests: tuple[str, float], **kind: str) -> None:
        write_report(self.tmp_path, shard, group, report(*tests, **kind))

    def keep(self, profile: dict[str, Any]) -> None:
        """Write the profile that --previous names."""
        self.previous.write_text(json.dumps(profile), encoding="utf-8")

    def run(self, *extra: str) -> subprocess.CompletedProcess[str]:
        node = shutil.which("node")
        assert node is not None, "node is not on PATH"
        paths = ["--artifacts", str(self.tmp_path), "--out", str(self.out)]
        return subprocess.run(
            [node, str(CLONE / WEIGHER), *paths, *extra],
            capture_output=True,
            text=True,
            timeout=40,
            check=False,
        )

    def weigh(self, *extra: str) -> dict[str, Any]:
        """The tables of one passing run over the --previous profile."""
        done = self.run("--previous", str(self.previous), *extra)
        assert done.returncode == 0, done.stdout + done.stderr
        return tables(read_json(self.out))


@pytest.fixture
def weigher(tmp_path: Path) -> Weigher:
    made = Weigher(tmp_path)
    made.keep(PREVIOUS)
    return made


@pytest.fixture
def three_reports(weigher: Weigher) -> Weigher:
    """Two shards: each group has a report in both but integration, which shard 2 has none of."""
    weigher.report(1, "functional", ("runs/basic/f1.spec.ts", 3.0), ("runs/basic/f1.spec.ts", 1.0))
    weigher.report(1, "integration", ("http/tls/i1.spec.ts", 40.0), ("ssh/login/i2.spec.ts", 2.0))
    weigher.report(1, "visual", ("lists/v1.spec.ts", 6.0))
    weigher.report(2, "functional", ("lists/sort/f2.spec.ts", 8.0))
    weigher.report(2, "visual", ("dashboard/v2.spec.ts", 2.5), ("lists/v3.spec.ts", 0.5))
    return weigher


class TestThreeReports:
    """The reports of the three groups give three tables."""

    def test_each_table_is_keyed_by_its_reports_files(self, three_reports: Weigher) -> None:
        assert three_reports.weigh() == {
            "functional": {"runs/basic/f1.spec.ts": 4.0, "lists/sort/f2.spec.ts": 8.0},
            "integration": {"http/tls/i1.spec.ts": 40.0, "ssh/login/i2.spec.ts": 2.0},
            "visual": {
                "lists/v1.spec.ts": 6.0,
                "dashboard/v2.spec.ts": 2.5,
                "lists/v3.spec.ts": 0.5,
            },
        }

    def test_the_summary_line_names_every_group(self, three_reports: Weigher) -> None:
        done = three_reports.run()

        (line,) = [line for line in done.stdout.splitlines() if line.startswith("Wrote ")]
        found = re.findall(r"(\d+) (functional|integration|visual) \((\d+)s\)", line)
        assert found == [
            ("2", "functional", "12"),
            ("2", "integration", "42"),
            ("3", "visual", "9"),
        ]

    def test_the_same_path_in_two_groups_stays_in_two_tables(self, weigher: Weigher) -> None:
        for number, group in enumerate(GROUPS, 1):
            weigher.report(1, group, ("lists/same.spec.ts", float(number)))

        assert weigher.weigh() == {
            "functional": {"lists/same.spec.ts": 1.0},
            "integration": {"lists/same.spec.ts": 2.0},
            "visual": {"lists/same.spec.ts": 3.0},
        }

    def test_the_time_between_two_tests_counts_for_the_first_integration_file(
        self, weigher: Weigher
    ) -> None:
        data = report(("http/tls/i1.spec.ts", 4.0), ("ssh/login/i2.spec.ts", 1.0))
        specs = data["suites"][0]["suites"][0]["specs"]
        late = START + timedelta(seconds=6)
        specs[1]["tests"][0]["results"][0]["startTime"] = late.isoformat()
        data["stats"]["duration"] = 7000
        write_report(weigher.tmp_path, 1, "integration", data)

        assert weigher.weigh()["integration"] == {
            "http/tls/i1.spec.ts": 6.0,
            "ssh/login/i2.spec.ts": 1.0,
        }

    def test_an_integration_file_in_two_shards_gets_its_mean(self, weigher: Weigher) -> None:
        weigher.report(1, "integration", ("http/tls/i1.spec.ts", 4.0))
        weigher.report(2, "integration", ("http/tls/i1.spec.ts", 8.0))

        assert weigher.weigh()["integration"] == {"http/tls/i1.spec.ts": 6.0}


class TestOneGroupRun:
    """A group with no report keeps its table of the previous profile."""

    @pytest.mark.parametrize("group", GROUPS)
    def test_the_other_groups_keep_their_tables(self, weigher: Weigher, group: str) -> None:
        weigher.report(1, group, (NEW[group], 5.0))
        weigher.report(2, group, (NEW[group], 5.0))

        assert weigher.weigh() == {**PREVIOUS, group: {NEW[group]: 5.0}}

    @pytest.mark.parametrize("lacking", GROUPS)
    def test_two_groups_are_replaced_and_the_third_is_kept(
        self, weigher: Weigher, lacking: str
    ) -> None:
        replaced = [group for group in GROUPS if group != lacking]
        for group in replaced:
            weigher.report(2, group, (NEW[group], 7.0))

        assert weigher.weigh() == {
            **PREVIOUS,
            **{group: {NEW[group]: 7.0} for group in replaced},
        }

    @pytest.mark.parametrize("group", GROUPS)
    def test_the_previous_profile_is_the_written_file_by_default(
        self, weigher: Weigher, group: str
    ) -> None:
        weigher.previous.rename(weigher.out)
        weigher.report(1, group, (NEW[group], 5.0))

        done = weigher.run()

        assert done.returncode == 0, done.stdout + done.stderr
        assert tables(read_json(weigher.out)) == {**PREVIOUS, group: {NEW[group]: 5.0}}

    @pytest.mark.parametrize("group", GROUPS)
    def test_a_group_the_previous_profile_lacks_is_added(
        self, weigher: Weigher, group: str
    ) -> None:
        others = {one: table for one, table in PREVIOUS.items() if one != group}
        weigher.keep(others)
        weigher.report(1, group, (NEW[group], 5.0))

        assert weigher.weigh() == {**others, group: {NEW[group]: 5.0}}

    def test_an_integration_run_needs_no_previous_profile(self, weigher: Weigher) -> None:
        weigher.previous.unlink()
        weigher.report(1, "integration", (NEW["integration"], 5.0))

        assert weigher.weigh() == {"integration": {NEW["integration"]: 5.0}}

    def test_a_report_with_no_test_replaces_the_integration_table(self, weigher: Weigher) -> None:
        for group in ("functional", "visual"):
            weigher.report(1, group, (NEW[group], 5.0))
        weigher.report(1, "integration")

        done = weigher.weigh()

        assert "integration" not in done
        assert "integration" in read_json(weigher.out)

    @pytest.mark.parametrize("group", GROUPS)
    def test_the_summary_line_names_every_group(self, weigher: Weigher, group: str) -> None:
        weigher.report(1, group, (NEW[group], 5.0))

        done = weigher.run("--previous", str(weigher.previous))

        lines = [line for line in done.stdout.splitlines() if line.startswith("Wrote ")]
        assert [named_groups(line) for line in lines] == [GROUPS], done.stdout + done.stderr


class TestAFileThatFails:
    """An integration file whose every test failed keeps its previous weight."""

    def test_its_previous_weight_is_kept_and_named(self, weigher: Weigher) -> None:
        file = "http/tls/old-i.spec.ts"
        weigher.report(1, "integration", (file, 1.0), status="failed")

        done = weigher.run("--previous", str(weigher.previous))

        note = f"  note: every integration test of {file} failed - kept its previous weight"
        assert note in done.stdout.splitlines(), done.stdout + done.stderr
        assert read_json(weigher.out)["integration"] == {file: 22.0}


@dataclass
class Tree:
    """A small work tree with the script, the weigher and the previous profile."""

    repo: Repo
    stubs: Stubs
    tmp_path: Path

    @property
    def weights(self) -> Path:
        return self.repo.root / WEIGHTS

    @property
    def artifacts(self) -> Path:
        return self.repo.root / ARTIFACTS

    def generate(self, *args: str) -> Run:
        env = stub_env(self.tmp_path, self.stubs)
        return run(self.repo, [str(self.repo.root / GENERATE), *args], env)


@pytest.fixture
def tree(tmp_path: Path) -> Tree:
    repo = Repo(tmp_path / "repo")
    copy_from_clone(repo, WEIGHER)
    copy_from_clone(repo, GENERATE)
    repo.write(WEIGHTS, [json.dumps(PREVIOUS)])
    (repo.root / ARTIFACTS / "shard-1").mkdir(parents=True)
    return Tree(repo, Stubs(tmp_path / "stubs"), tmp_path)


class TestGenerate:
    """generate-shard-weights.sh takes a folder that holds a report of any group."""

    @pytest.mark.parametrize("group", GROUPS)
    def test_a_folder_with_only_one_groups_reports(self, tree: Tree, group: str) -> None:
        for shard in (1, 2):
            write_report(tree.artifacts, shard, group, report((NEW[group], 5.0)))

        done = tree.generate()

        assert done.code == 0, done.lines
        assert tables(read_json(tree.weights)) == {**PREVIOUS, group: {NEW[group]: 5.0}}

    def test_a_folder_given_by_name(self, tree: Tree) -> None:
        given = tree.tmp_path / "given"
        write_report(given, 3, "integration", report((NEW["integration"], 5.0)))

        done = tree.generate(str(given))

        assert done.code == 0, done.lines
        assert read_json(tree.weights)["integration"] == {NEW["integration"]: 5.0}

    def test_a_folder_is_refused_until_it_holds_a_report(self, tree: Tree) -> None:
        refused = tree.generate()

        assert refused.code == 1, refused.lines
        assert any("No Playwright JSON reports" in line for line in refused.lines)
        assert read_json(tree.weights) == PREVIOUS

        write_report(tree.artifacts, 1, "integration", report((NEW["integration"], 5.0)))
        accepted = tree.generate()

        assert accepted.code == 0, accepted.lines
