"""Tests for scripts/e2e/e2e-shard-plan.mjs over a fake `playwright --list` of the three groups."""

import json
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any

import pytest

from tests.scripts.script_support import CLONE, Stubs

PLANNER = CLONE / "scripts" / "e2e" / "e2e-shard-plan.mjs"
EMPTY_DB = "empty-db-dark"
GROUPS = ["functional", "integration", "visual"]
CONFIGS = {
    "functional": "playwright.functional.config.ts",
    "integration": "playwright.integration.config.ts",
    "visual": "playwright.config.ts",
}
# Plan file kind -> the group its files are of.
KINDS = {
    "functional": "functional",
    "integration": "integration",
    "visual": "visual",
    "empty-db": "visual",
}

FUNCTIONAL = {"a.spec.ts": 30.0, "b.spec.ts": 20.0, "c.spec.ts": 10.0, "d.spec.ts": 5.0}
# Integration file -> (weight, {project: test count}); a.spec.ts is also a functional path.
INTEGRATION = {
    "http/i1.spec.ts": (40.0, {"integration-workflow": 1}),
    "ssh/i2.spec.ts": (25.0, {"integration-destructive": 2}),
    "sql/i3.spec.ts": (14.0, {"integration-dark": 3}),
    "a.spec.ts": (8.0, {"integration-workflow": 1}),
}
# Visual file -> (weight, {project: test count}).
VISUAL = {
    "dashboard/e1.spec.ts": (6.0, {EMPTY_DB: 2}),
    "dashboard/e2.spec.ts": (4.0, {EMPTY_DB: 1}),
    "dashboard/e3.spec.ts": (8.0, {EMPTY_DB: 3}),
    "lists/n1.spec.ts": (9.0, {"fixture-dark": 3}),
    "lists/n2.spec.ts": (7.0, {"fixture-dark": 2}),
    "runs/w1.spec.ts": (5.0, {"visual-workflow": 2}),
}
WEIGHTS = {
    "functional": FUNCTIONAL,
    "integration": {f: w for f, (w, _projects) in INTEGRATION.items()},
    "visual": {f: w for f, (w, _projects) in VISUAL.items()},
}
# Group -> {file: {project: test count}}, as its config lists it.
LISTED: dict[str, dict[str, dict[str, int]]] = {
    "functional": {f: {"functional-workflow": 1} for f in FUNCTIONAL},
    "integration": {f: projects for f, (_w, projects) in INTEGRATION.items()},
    "visual": {f: projects for f, (_w, projects) in VISUAL.items()},
}
TESTS = {
    group: sum(sum(projects.values()) for projects in files.values())
    for group, files in LISTED.items()
}
PLANNED = {
    "functional": sorted(FUNCTIONAL),
    "integration": sorted(INTEGRATION),
    "visual": ["lists/n1.spec.ts", "lists/n2.spec.ts", "runs/w1.spec.ts"],
    "empty-db": ["dashboard/e1.spec.ts", "dashboard/e2.spec.ts", "dashboard/e3.spec.ts"],
}

# Prints the JSON list report of the config a call names, cut to the projects it names.
FAKE_PLAYWRIGHT = """
listed = {listed!r}
configs = [a.removeprefix("--config=") for a in ARGS if a.startswith("--config=")]
projects = [a.removeprefix("--project=") for a in ARGS if a.startswith("--project=")]
specs = []
for f, counts in listed[configs[0] if configs else {default!r}].items():
    kept = {{p: n for p, n in counts.items() if not projects or p in projects}}
    tests = [{{"projectName": p}} for p, n in kept.items() for _ in range(n)]
    if tests:
        specs.append({{"file": f, "tests": tests}})
print(json.dumps({{"suites": [{{"specs": specs, "suites": []}}]}}))
"""


@pytest.fixture
def e2e_dir(tmp_path: Path) -> Path:
    """A tests/e2e folder with a fake playwright binary and a weights file."""
    folder = tmp_path / "tests" / "e2e"
    stubs = Stubs(tmp_path / "stubs")
    binary = stubs.tool(
        "playwright",
        FAKE_PLAYWRIGHT.format(
            listed={CONFIGS[group]: files for group, files in LISTED.items()},
            default=CONFIGS["visual"],
        ),
    )
    target = folder / "node_modules" / ".bin" / "playwright"
    target.parent.mkdir(parents=True)
    shutil.copy2(binary, target)
    write_weights(folder, WEIGHTS)
    return folder


def write_weights(e2e_dir: Path, weights: dict[str, Any]) -> None:
    (e2e_dir / "shard-weights.json").write_text(json.dumps(weights), encoding="utf-8")


def plan(e2e_dir: Path, *args: str) -> subprocess.CompletedProcess[str]:
    node = shutil.which("node")
    assert node is not None, "node is not on PATH"
    log = str(e2e_dir.parents[1] / "stubs" / "calls.jsonl")
    return subprocess.run(
        [
            node,
            str(PLANNER),
            "--weights",
            str(e2e_dir / "shard-weights.json"),
            "--e2e-dir",
            str(e2e_dir),
            *args,
        ],
        cwd=e2e_dir,
        env={"PATH": f"{Path(node).parent}:/usr/bin:/bin", "STUB_LOG": log, "HOME": str(e2e_dir)},
        capture_output=True,
        text=True,
        timeout=40,
        check=False,
    )


def read_plan(folder: Path) -> dict[str, list[str]]:
    plans = {kind: folder / f"plan-{kind}.txt" for kind in KINDS}
    missing = [path.name for path in plans.values() if not path.is_file()]
    assert missing == [], f"The planner wrote no {missing} into {folder.name}."
    return {kind: path.read_text(encoding="utf-8").split() for kind, path in plans.items()}


def preview(e2e_dir: Path, out: Path, shards: int, *extra: str) -> subprocess.CompletedProcess[str]:
    """A passing plan of every shard."""
    done = plan(e2e_dir, "--shards", str(shards), "--artifacts", str(out), *extra)
    assert done.returncode == 0, done.stdout + done.stderr
    return done


def all_shards(e2e_dir: Path, out: Path, shards: int, *extra: str) -> list[dict[str, list[str]]]:
    preview(e2e_dir, out, shards, *extra)
    return [read_plan(out / f"shard-{k}") for k in range(1, shards + 1)]


def planned_files(folder: Path, kind: str) -> list[str]:
    """The files of one plan file, sorted."""
    return sorted((folder / f"plan-{kind}.txt").read_text(encoding="utf-8").split())


def one_shard(
    e2e_dir: Path, out: Path, index: int, shards: int, *extra: str
) -> subprocess.CompletedProcess[str]:
    """The plan one container makes for itself."""
    place = ["--shards", str(shards), "--shard-index", str(index), "--out-dir", str(out)]
    done = plan(e2e_dir, *place, *extra)
    assert done.returncode == 0, done.stdout + done.stderr
    return done


def union(bins: list[dict[str, list[str]]], kind: str) -> list[str]:
    return sorted(f for b in bins for f in b[kind])


def planned(bins: list[dict[str, list[str]]]) -> dict[str, list[str]]:
    return {kind: union(bins, kind) for kind in KINDS}


def counted_tests(out: Path, shards: int) -> int:
    """The sum of the test counts the planner wrote for its shards."""
    files = [out / f"shard-{k}" / "plan-tests.txt" for k in range(1, shards + 1)]
    return sum(int(file.read_text(encoding="utf-8")) for file in files)


def listings(e2e_dir: Path) -> list[list[str]]:
    """The arguments of every Playwright call."""
    log = e2e_dir.parents[1] / "stubs" / "calls.jsonl"
    return [json.loads(line)["args"] for line in log.read_text("utf-8").splitlines()]


def listed_configs(e2e_dir: Path) -> list[str]:
    """Every config the planner listed, sorted."""
    return sorted(
        arg.removeprefix("--config=")
        for args in listings(e2e_dir)
        for arg in args
        if arg.startswith("--config=")
    )


SPECS = ",".join(
    [
        "functional/a.spec.ts",
        "functional/c.spec.ts",
        "integration/http/i1.spec.ts",
        "integration/sql/i3.spec.ts",
        "visual/dashboard/e1.spec.ts",
        "visual/dashboard/e2.spec.ts",
        "visual/lists/n1.spec.ts",
    ]
)
INTEGRATION_SPECS = ",".join(f"integration/{f}" for f in INTEGRATION)


class TestWithoutList:
    """Without --specs every listed file is planned."""

    def test_every_file_is_planned(self, e2e_dir: Path, tmp_path: Path) -> None:
        bins = all_shards(e2e_dir, tmp_path / "out", 3)

        assert planned(bins) == PLANNED
        owners = [b for b in bins if b["empty-db"]]
        assert len(owners) == 1
        assert sorted(owners[0]["empty-db"]) == PLANNED["empty-db"]

    def test_each_integration_file_lands_on_exactly_one_shard(
        self, e2e_dir: Path, tmp_path: Path
    ) -> None:
        bins = all_shards(e2e_dir, tmp_path / "out", 4)

        assert union(bins, "integration") == sorted(INTEGRATION)

    def test_every_test_is_counted_once(self, e2e_dir: Path, tmp_path: Path) -> None:
        preview(e2e_dir, tmp_path / "out", 3)

        assert counted_tests(tmp_path / "out", 3) == sum(TESTS.values())

    def test_every_container_computes_the_same_bins(self, e2e_dir: Path, tmp_path: Path) -> None:
        expected = all_shards(e2e_dir, tmp_path / "all", 3)

        for k in (1, 2, 3):
            one_shard(e2e_dir, tmp_path / f"shard-{k}", k, 3)
            assert read_plan(tmp_path / f"shard-{k}") == expected[k - 1]


class TestWithList:
    """With --specs only the listed files are packed, with the same weights."""

    def test_only_the_listed_files_are_planned(self, e2e_dir: Path, tmp_path: Path) -> None:
        bins = all_shards(e2e_dir, tmp_path / "out", 3, "--specs", SPECS)

        assert union(bins, "functional") == ["a.spec.ts", "c.spec.ts"]
        assert union(bins, "integration") == ["http/i1.spec.ts", "sql/i3.spec.ts"]
        assert union(bins, "visual") == ["lists/n1.spec.ts"]

    def test_listed_empty_db_files_go_together_onto_one_shard(
        self, e2e_dir: Path, tmp_path: Path
    ) -> None:
        bins = all_shards(e2e_dir, tmp_path / "out", 3, "--specs", SPECS)

        owners = [b for b in bins if b["empty-db"]]
        assert len(owners) == 1
        assert sorted(owners[0]["empty-db"]) == ["dashboard/e1.spec.ts", "dashboard/e2.spec.ts"]

    def test_a_list_with_no_empty_db_file_gives_no_shard_the_project(
        self, e2e_dir: Path, tmp_path: Path
    ) -> None:
        specs = "functional/b.spec.ts,integration/ssh/i2.spec.ts,visual/lists/n2.spec.ts"

        bins = all_shards(e2e_dir, tmp_path / "out", 2, "--specs", specs)

        assert union(bins, "functional") == ["b.spec.ts"]
        assert union(bins, "integration") == ["ssh/i2.spec.ts"]
        assert union(bins, "visual") == ["lists/n2.spec.ts"]
        assert union(bins, "empty-db") == []

    def test_each_file_lands_on_exactly_one_shard(self, e2e_dir: Path, tmp_path: Path) -> None:
        bins = all_shards(e2e_dir, tmp_path / "out", 2, "--specs", SPECS)

        functional = [f for b in bins for f in b["functional"]]
        integration = [f for b in bins for f in b["integration"]]
        visual = [f for b in bins for f in b["visual"]]
        assert len(functional) == len(set(functional)) == 2
        assert len(integration) == len(set(integration)) == 2
        assert len(visual) == len(set(visual)) == 1

    def test_every_container_computes_the_same_bins(self, e2e_dir: Path, tmp_path: Path) -> None:
        shards = 3
        expected = all_shards(e2e_dir, tmp_path / "all", shards, "--specs", SPECS)

        for k in range(1, shards + 1):
            out = tmp_path / f"shard-{k}"
            one_shard(e2e_dir, out, k, shards, "--specs", SPECS)
            assert read_plan(out) == expected[k - 1]

    @pytest.mark.parametrize(
        ("spec", "kind"),
        [
            ("functional/d.spec.ts", "functional"),
            ("integration/ssh/i2.spec.ts", "integration"),
            ("./integration/ssh/i2.spec.ts", "integration"),
            ("visual/lists/n2.spec.ts", "visual"),
            ("visual/dashboard/e3.spec.ts", "empty-db"),
        ],
    )
    def test_one_listed_file_fills_one_shard(
        self, e2e_dir: Path, tmp_path: Path, spec: str, kind: str
    ) -> None:
        bins = all_shards(e2e_dir, tmp_path / "out", 1, "--specs", spec)

        file = spec.removeprefix("./").split("/", 1)[1]
        assert bins == [{one: [file] if one == kind else [] for one in KINDS}]

    @pytest.mark.parametrize("group", ["functional", "integration"])
    def test_the_same_path_in_another_group_is_another_file(
        self, e2e_dir: Path, tmp_path: Path, group: str
    ) -> None:
        bins = all_shards(e2e_dir, tmp_path / "out", 2, "--specs", f"{group}/a.spec.ts")

        assert planned(bins) == {kind: ["a.spec.ts"] if kind == group else [] for kind in KINDS}

    def test_only_the_listed_tests_are_counted(self, e2e_dir: Path, tmp_path: Path) -> None:
        preview(e2e_dir, tmp_path / "out", 3, "--specs", SPECS)

        assert counted_tests(tmp_path / "out", 3) == 12


class TestIntegrationWeights:
    """Integration files are packed by weights.integration."""

    @pytest.mark.parametrize(
        "extra",
        [[], ["--specs", INTEGRATION_SPECS], ["--groups", "integration"]],
        ids=["full", "specs", "groups"],
    )
    def test_a_heavy_file_gets_a_shard_of_its_own(
        self, e2e_dir: Path, tmp_path: Path, extra: list[str]
    ) -> None:
        heavy = "sql/i3.spec.ts"
        weights = {**WEIGHTS, "integration": {**WEIGHTS["integration"], heavy: 1000.0}}
        write_weights(e2e_dir, weights)

        bins = all_shards(e2e_dir, tmp_path / "out", 2, *extra)

        (own,) = [b for b in bins if heavy in b["integration"]]
        assert own == {"functional": [], "integration": [heavy], "visual": [], "empty-db": []}
        assert union(bins, "integration") == sorted(INTEGRATION)

    def test_listed_files_are_packed_heaviest_first(self, e2e_dir: Path, tmp_path: Path) -> None:
        bins = all_shards(e2e_dir, tmp_path / "out", 2, "--specs", INTEGRATION_SPECS)

        assert [b["integration"] for b in bins] == [
            ["http/i1.spec.ts"],
            ["ssh/i2.spec.ts", "sql/i3.spec.ts", "a.spec.ts"],
        ]

    @pytest.mark.parametrize("group", ["functional", "integration"])
    def test_each_group_weighs_a_shared_path_by_its_own_table(
        self, e2e_dir: Path, tmp_path: Path, group: str
    ) -> None:
        light = {"functional": {"a.spec.ts": 1.0, "b.spec.ts": 2.0}}
        light["integration"] = {"a.spec.ts": 1.0, "http/i1.spec.ts": 2.0}
        light[group]["a.spec.ts"] = 100.0
        write_weights(e2e_dir, {**WEIGHTS, **light})
        specs = [f"{one}/{file}" for one, table in light.items() for file in table]

        bins = all_shards(e2e_dir, tmp_path / "out", 2, "--specs", ",".join(specs))

        (own,) = [b for b in bins if "a.spec.ts" in b[group]]
        assert own == {kind: ["a.spec.ts"] if kind == group else [] for kind in KINDS}

    def test_a_new_file_weighs_its_tests_by_the_integration_seconds_per_test(
        self, e2e_dir: Path, tmp_path: Path
    ) -> None:
        # 100 s per integration test, so the new files weigh 200 s and 300 s.
        write_weights(e2e_dir, {**WEIGHTS, "integration": {"http/i1.spec.ts": 100.0}})
        specs = [f"integration/{f}" for f in INTEGRATION if f != "a.spec.ts"]

        bins = all_shards(e2e_dir, tmp_path / "out", 2, "--specs", ",".join(specs))

        assert [b["integration"] for b in bins] == [
            ["sql/i3.spec.ts"],
            ["ssh/i2.spec.ts", "http/i1.spec.ts"],
        ]

    def test_new_files_are_counted_in_the_note(self, e2e_dir: Path, tmp_path: Path) -> None:
        write_weights(e2e_dir, {**WEIGHTS, "integration": {"http/i1.spec.ts": 100.0}})

        done = one_shard(e2e_dir, tmp_path / "out", 1, 1, "--specs", INTEGRATION_SPECS)

        assert "3 new file(s) weighted by test count" in done.stdout


class TestWorkflowVisualFiles:
    """A file of the project visual-workflow is a visual file like any other."""

    def test_it_is_planned_with_the_visual_files(self, e2e_dir: Path, tmp_path: Path) -> None:
        preview(e2e_dir, tmp_path / "out", 1)

        assert planned_files(tmp_path / "out" / "shard-1", "visual") == PLANNED["visual"]
        assert planned_files(tmp_path / "out" / "shard-1", "empty-db") == PLANNED["empty-db"]

    def test_it_is_planned_from_a_list(self, e2e_dir: Path, tmp_path: Path) -> None:
        preview(e2e_dir, tmp_path / "out", 1, "--specs", "visual/runs/w1.spec.ts")

        assert planned_files(tmp_path / "out" / "shard-1", "visual") == ["runs/w1.spec.ts"]
        assert planned_files(tmp_path / "out" / "shard-1", "empty-db") == []
        assert counted_tests(tmp_path / "out", 1) == 2


GROUP_RUNS = [
    ["functional"],
    ["integration"],
    ["visual"],
    ["functional", "integration"],
    ["functional", "visual"],
    ["integration", "visual"],
    GROUPS,
]


@pytest.mark.parametrize("groups", GROUP_RUNS, ids=",".join)
class TestGroups:
    """With --groups only the named groups are listed and planned."""

    def test_only_these_groups_are_planned(
        self, e2e_dir: Path, tmp_path: Path, groups: list[str]
    ) -> None:
        bins = all_shards(e2e_dir, tmp_path / "out", 3, "--groups", ",".join(groups))

        assert planned(bins) == {
            kind: PLANNED[kind] if group in groups else [] for kind, group in KINDS.items()
        }
        assert len([b for b in bins if b["empty-db"]]) == (1 if "visual" in groups else 0)

    def test_only_planned_tests_are_counted(
        self, e2e_dir: Path, tmp_path: Path, groups: list[str]
    ) -> None:
        preview(e2e_dir, tmp_path / "out", 3, "--groups", ",".join(groups))

        assert counted_tests(tmp_path / "out", 3) == sum(TESTS[group] for group in groups)

    def test_every_container_computes_the_same_bins(
        self, e2e_dir: Path, tmp_path: Path, groups: list[str]
    ) -> None:
        extra = ["--groups", ",".join(groups)]
        expected = all_shards(e2e_dir, tmp_path / "all", 3, *extra)

        for k in (1, 2, 3):
            one_shard(e2e_dir, tmp_path / f"shard-{k}", k, 3, *extra)
            assert read_plan(tmp_path / f"shard-{k}") == expected[k - 1]

    def test_only_the_configs_of_these_groups_are_listed(
        self, e2e_dir: Path, tmp_path: Path, groups: list[str]
    ) -> None:
        preview(e2e_dir, tmp_path / "out", 2, "--groups", ",".join(groups))

        assert listed_configs(e2e_dir) == sorted(CONFIGS[group] for group in groups)
        assert len(listings(e2e_dir)) == len(groups)


class TestUnknownGroup:
    """A group no config holds stops the plan with exit 1."""

    @pytest.mark.parametrize(
        ("given", "named"),
        [
            ("services", "services"),
            ("functional,bogus", "bogus"),
            ("bogus,visual,other", "bogus, other"),
        ],
        ids=["only", "one-of-two", "two-of-three"],
    )
    def test_it_is_named_and_nothing_is_planned(
        self, e2e_dir: Path, tmp_path: Path, given: str, named: str
    ) -> None:
        out = tmp_path / "out"

        done = plan(e2e_dir, "--shards", "2", "--artifacts", str(out), "--groups", given)

        assert done.returncode == 1
        assert done.stderr.splitlines() == [f"e2e-shard-plan: unknown group: {named}"]
        assert not out.exists()


class TestUnpicked:
    """A listed file that no config picks up stops the plan with exit 2."""

    @pytest.mark.parametrize(
        "spec",
        [
            "functional/none/nope.spec.ts",
            "integration/none/nope.spec.ts",
            "visual/none/nope.spec.ts",
            "integration/b.spec.ts",
            "integration/runs/w1.spec.ts",
            "functional/http/i1.spec.ts",
            "http/i1.spec.ts",
        ],
    )
    def test_only_the_file_in_no_config_is_named(
        self, e2e_dir: Path, tmp_path: Path, spec: str
    ) -> None:
        good = [f"{group}/{file}" for group, files in LISTED.items() for file in files]
        out = tmp_path / "out"

        done = plan(
            e2e_dir, "--shards", "2", "--artifacts", str(out), "--specs", ",".join([*good, spec])
        )

        assert done.stdout.splitlines() == [f"Not in any Playwright config: {spec}"]
        assert done.returncode == 2
        assert not out.exists()


class TestListing:
    """The planner lists each group with its --config= and no --project."""

    def test_each_config_is_listed_once(self, e2e_dir: Path, tmp_path: Path) -> None:
        preview(e2e_dir, tmp_path / "out", 2)

        assert len(listings(e2e_dir)) == 3
        assert listed_configs(e2e_dir) == sorted(CONFIGS.values())

    @pytest.mark.parametrize("group", GROUPS)
    def test_the_listing_names_no_project(self, e2e_dir: Path, tmp_path: Path, group: str) -> None:
        preview(e2e_dir, tmp_path / "out", 2)

        found = [args for args in listings(e2e_dir) if f"--config={CONFIGS[group]}" in args]
        assert len(found) == 1, f"{group} is not listed by its config."
        assert [arg for arg in found[0] if arg.startswith("--project")] == []
        assert "--list" in found[0]


def named_groups(line: str) -> list[str]:
    """The groups a line names, in order."""
    return list(dict.fromkeys(re.findall(r"\b(?:functional|integration|visual)\b", line)))


class TestShardLines:
    """Each shard's line names the three groups in their order."""

    def test_the_preview_line_of_each_shard(self, e2e_dir: Path, tmp_path: Path) -> None:
        done = preview(e2e_dir, tmp_path / "out", 2)

        lines = [line for line in done.stdout.splitlines() if re.match(r" *shard \d+:", line)]
        assert [named_groups(line) for line in lines] == [GROUPS, GROUPS], done.stdout

    def test_the_line_of_one_container(self, e2e_dir: Path, tmp_path: Path) -> None:
        done = one_shard(e2e_dir, tmp_path / "out", 1, 1)

        (line,) = [line for line in done.stdout.splitlines() if line.startswith("shard 1/1")]
        assert named_groups(line) == GROUPS
        found = re.findall(r"(\d+) (?:functional|integration|visual)\b", line)
        assert found == [str(len(PLANNED[group])) for group in GROUPS]
