"""Tests for scripts/gate/15-playwright.sh with stub containers: spec list, groups, shards."""

import json
import re
import shutil
from pathlib import Path

import pytest

from tests.scripts.gate_support import (
    BAD_OPTION,
    FAILED_BUILD,
    NO_E2E_IMAGE,
    GateContract,
    GateRun,
    copy_gate,
    copy_ignores,
    failed_reason,
    gate_path,
    log_paths,
)
from tests.scripts.image_support import (
    NO_FETCH,
    builds,
    built_tag,
    ci_image,
    e2e_image,
    image_changes,
    store_podman,
)
from tests.scripts.script_support import (
    NODE_BODY,
    PODMAN_BODY,
    Call,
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

NUMBER = 15
SCRIPT = gate_path(NUMBER)
PLANNER = "scripts/e2e/e2e-shard-plan.mjs"
STACK = "scripts/e2e/e2e-stack.sh"
RUN_SHARD_SCRIPT = "scripts/e2e/run-e2e-shard.sh"
WEIGHTS = "tests/e2e/shard-weights.json"
FULL = "full"
FUNCTIONAL = [f"area{n}/f{n}.spec.ts" for n in range(1, 11)]
INTEGRATION = [
    "http/http-plugin/i1.spec.ts",
    "sql/sql-query/i2.spec.ts",
    "ssh/ssh-exec/i3.spec.ts",
]
VISUAL = {"dashboard/v-dash-01.spec.ts": "empty-db-dark", "lists/v-list-01.spec.ts": "fixture-dark"}
# Group -> {file: project}, in run order.
GROUPS: dict[str, dict[str, str]] = {
    "functional": dict.fromkeys(FUNCTIONAL, "functional-workflow"),
    "integration": dict.fromkeys(INTEGRATION, "integration-workflow"),
    "visual": VISUAL,
}
CONFIGS = {
    "playwright.functional.config.ts": GROUPS["functional"],
    "playwright.integration.config.ts": GROUPS["integration"],
    "playwright.config.ts": GROUPS["visual"],
}
NO_STACK = "No service stack: the run holds no integration spec."

# Lists the config that --config= names, or playwright.config.ts as Playwright does.
FAKE_PLAYWRIGHT = """
configs = {configs!r}
names = [a.removeprefix("--config=") for a in ARGS if a.startswith("--config=")]
name = names[-1] if names else "playwright.config.ts"
if name not in configs:
    print("Error: " + name + " does not exist")
    sys.exit(1)
specs = [{{"file": f, "tests": [{{"projectName": p}}]}} for f, p in configs[name].items()]
print(json.dumps({{"suites": [{{"specs": specs, "suites": []}}]}}))
"""

# The .stats numbers of each group's report.
REPORT_STATS = {
    "functional": {"expected": 3, "unexpected": 1, "flaky": 1, "skipped": 2},
    "integration": {"expected": 20, "unexpected": 4, "flaky": 2, "skipped": 4},
    "visual": {"expected": 500, "unexpected": 0, "flaky": 0, "skipped": 100},
}
REPORT_TOTALS = {"functional": 7, "integration": 30, "visual": 600}

# A shard container's run: writes the files a test asks for and takes a few seconds.
RUN_SHARD = (
    f"STATS = {REPORT_STATS!r}"
    + """
print(f"[shard-{os.environ.get('SHARD_INDEX')}/{os.environ.get('SHARD_TOTAL')}] starting shard")
root = os.path.abspath(os.path.join(os.path.dirname(sys.argv[0]), "..", ".."))
artifacts = os.path.join(root, "ci-output/e2e-artifacts/shard-" + os.environ["SHARD_INDEX"])
for group in filter(None, os.environ.get("STUB_REPORTS", "").split(",")):
    with open(os.path.join(artifacts, group + "-report.json"), "w", encoding="utf-8") as report:
        json.dump({"stats": STATS[group]}, report)
if "STUB_SUMMARY" in os.environ:
    with open(os.path.join(artifacts, "summary.txt"), "w", encoding="utf-8") as summary:
        summary.write("shard=" + os.environ["SHARD_INDEX"] + "\\n")
for number in range(int(os.environ.get("STUB_STARTED", "0"))):
    print(f"[{number + 1}/9] a test", flush=True)
time.sleep(float(os.environ.get("STUB_SHARD_SECONDS", "0")))
sys.exit(1 if "shard-" + os.environ.get("SHARD_INDEX", "") in FAIL else 0)
"""
)

# jq, which the CI image does not hold: the test count of every report file it is given.
JQ_BODY = """
total = 0
for path in filter(os.path.isfile, ARGS):
    with open(path, encoding="utf-8") as report:
        total += sum(json.load(report)["stats"].values())
print(total)
"""


@pytest.fixture
def repo(tmp_path: Path) -> Repo:
    tree = Repo(tmp_path / "repo")
    copy_ignores(tree)
    copy_gate(tree, NUMBER)
    copy_from_clone(tree, PLANNER)
    copy_from_clone(tree, "scripts/e2e/e2e-shard-weights.mjs")
    tree.write("frontend/package.json", ['{"name": "frontend"}'])
    (tree.root / "frontend" / "node_modules").mkdir(parents=True)
    tree.write("tests/e2e/package.json", ['{"name": "e2e"}'])
    for group, files in GROUPS.items():
        for rel in files:
            tree.write(f"tests/e2e/{group}/{rel}", ["// a spec"])
    weights = {
        "functional": {rel: 10.0 + n for n, rel in enumerate(FUNCTIONAL)},
        "integration": {rel: 8.0 for rel in INTEGRATION},
        "visual": {rel: 5.0 for rel in VISUAL},
    }
    tree.write(WEIGHTS, [json.dumps(weights)])
    return tree


@pytest.fixture
def stubs(tmp_path: Path, repo: Repo) -> Stubs:
    tools = Stubs(tmp_path / "stubs")
    tools.podman()
    tools.node_tools()
    tools.tool("jq", JQ_BODY)
    playwright = tools.tool("playwright", FAKE_PLAYWRIGHT.format(configs=CONFIGS))
    target = repo.root / "tests" / "e2e" / "node_modules" / ".bin" / "playwright"
    target.parent.mkdir(parents=True)
    shutil.copy2(playwright, target)
    tools.script(repo, gate_path(1), key="branch")
    tools.script(repo, STACK)
    tools.script(repo, RUN_SHARD_SCRIPT, RUN_SHARD)
    return tools


def playwright_ci(repo: Repo, stubs: Stubs, tmp_path: Path, *specs: str, **extra: str) -> Run:
    refuse_shared_temp(repo, SCRIPT, PLANNER)
    env = stub_env(tmp_path, stubs, **extra)
    return run(repo, [str(repo.root / SCRIPT), *specs], env, timeout=50)


@pytest.fixture
def passing(repo: Repo, stubs: Stubs, tmp_path: Path) -> GateRun:
    return GateRun(playwright_ci(repo, stubs, tmp_path, f"functional/{FUNCTIONAL[0]}"), repo, stubs)


@pytest.fixture
def failing(repo: Repo, stubs: Stubs, tmp_path: Path) -> GateRun:
    specs = [f"functional/{FUNCTIONAL[0]}", f"functional/{FUNCTIONAL[1]}"]
    return GateRun(playwright_ci(repo, stubs, tmp_path, *specs, STUB_FAIL="shard-2"), repo, stubs)


@pytest.fixture
def usage_error(repo: Repo, stubs: Stubs, tmp_path: Path) -> GateRun:
    return GateRun(playwright_ci(repo, stubs, tmp_path, BAD_OPTION), repo, stubs)


class TestResultAndLog(GateContract):
    NUMBER = NUMBER


class TestImage:
    """Every shard runs the E2E image of the tree, built first when it is missing."""

    def test_every_shard_runs_the_tree_image(
        self, repo: Repo, stubs: Stubs, tmp_path: Path
    ) -> None:
        result = playwright_ci(repo, stubs, tmp_path, FULL)

        assert result.code == 0, result.lines
        runs = container_runs(stubs)
        assert runs
        assert all(e2e_image(repo.root) in call.args for call in runs)

    def test_missing_images_are_built_once_then_used(
        self, repo: Repo, stubs: Stubs, tmp_path: Path
    ) -> None:
        store_podman(stubs)

        result = playwright_ci(repo, stubs, tmp_path, f"functional/{FUNCTIONAL[0]}", **NO_FETCH)

        assert result.code == 0, result.lines
        name = e2e_image(repo.root)
        assert [built_tag(c) for c in builds(stubs)] == [ci_image(repo.root), name]
        runs = container_runs(stubs)
        assert runs
        assert all(name in call.args for call in runs)
        assert image_changes(stubs) == []


class TestWhatItRuns:
    """A spec list or the full suite by name; with neither it runs nothing."""

    def test_no_argument_is_a_usage_error(self, repo: Repo, stubs: Stubs, tmp_path: Path) -> None:
        result = playwright_ci(repo, stubs, tmp_path)

        assert result.code == 2, result.lines
        assert container_runs(stubs) == []

    def test_full_runs_every_shard(self, repo: Repo, stubs: Stubs, tmp_path: Path) -> None:
        result = playwright_ci(repo, stubs, tmp_path, FULL)

        assert result.code == 0, result.lines
        assert {env_value(c, "SHARD_TOTAL") for c in container_runs(stubs)} == {"8"}

    def test_the_usage_names_full_and_every_group(
        self, repo: Repo, stubs: Stubs, tmp_path: Path
    ) -> None:
        result = playwright_ci(repo, stubs, tmp_path)

        words = set(re.findall(r"\w+", " ".join(result.lines)))
        assert {FULL, *GROUPS} <= words, result.lines


def container_runs(stubs: Stubs) -> list[Call]:
    return [c for c in stubs.calls("podman") if c.args[:1] == ["run"]]


def env_value(call: Call, name: str) -> str | None:
    """The value a podman run call passes for one container variable."""
    for i, arg in enumerate(call.args):
        value = call.args[i + 1] if arg in ("-e", "--env") and i + 1 < len(call.args) else arg
        if value.startswith(f"{name}="):
            return value.split("=", 1)[1]
    return None


def volumes(call: Call) -> dict[str, str]:
    """Container path -> host path of each -v of a podman run call."""
    found = {}
    for i, arg in enumerate(call.args):
        if arg in ("-v", "--volume") and i + 1 < len(call.args):
            host, inside = call.args[i + 1].split(":")[:2]
            found[inside] = host
    return found


class TestSpecList:
    """Spec paths relative to tests/e2e are split across up to 8 shards."""

    def test_a_short_list_runs_one_shard_per_file(
        self, repo: Repo, stubs: Stubs, tmp_path: Path
    ) -> None:
        specs = [f"functional/{FUNCTIONAL[0]}", f"functional/{FUNCTIONAL[1]}"]
        specs.append("visual/dashboard/v-dash-01.spec.ts")

        result = playwright_ci(repo, stubs, tmp_path, *specs)

        assert result.code == 0, result.lines
        runs = container_runs(stubs)
        assert len(runs) == 3
        assert sorted(env_value(c, "SHARD_INDEX") or "" for c in runs) == ["1", "2", "3"]
        assert {env_value(c, "SHARD_TOTAL") for c in runs} == {"3"}

    def test_a_long_list_uses_at_most_8_shards(
        self, repo: Repo, stubs: Stubs, tmp_path: Path
    ) -> None:
        specs = [f"functional/{rel}" for rel in FUNCTIONAL]

        result = playwright_ci(repo, stubs, tmp_path, *specs)

        assert result.code == 0, result.lines
        runs = container_runs(stubs)
        assert len(runs) == 8
        assert {env_value(c, "SHARD_TOTAL") for c in runs} == {"8"}

    def test_one_spec_runs_one_shard(self, repo: Repo, stubs: Stubs, tmp_path: Path) -> None:
        result = playwright_ci(repo, stubs, tmp_path, "visual/lists/v-list-01.spec.ts")

        assert result.code == 0, result.lines
        runs = container_runs(stubs)
        assert len(runs) == 1
        assert env_value(runs[0], "SHARD_TOTAL") == "1"

    @pytest.mark.parametrize(
        "specs",
        [
            [f"integration/{INTEGRATION[0]}"],
            [f"./integration/{INTEGRATION[0]}", f"functional/{FUNCTIONAL[0]}"],
            [
                "visual/lists/v-list-01.spec.ts",
                f"integration/{INTEGRATION[1]}",
                f"functional/{FUNCTIONAL[0]}",
            ],
        ],
        ids=["only", "dot-slash", "every-group"],
    )
    def test_a_list_with_an_integration_spec_runs(
        self, repo: Repo, stubs: Stubs, tmp_path: Path, specs: list[str]
    ) -> None:
        result = playwright_ci(repo, stubs, tmp_path, *specs)

        assert result.code == 0, result.lines
        runs = container_runs(stubs)
        assert len(runs) == len(specs)
        listed = ",".join(spec.removeprefix("./") for spec in specs)
        assert {env_value(c, "WAVE_E2E_SPECS") for c in runs} == {listed}
        assert planned_files(repo) == {
            group: sorted(
                spec.removeprefix("./").removeprefix(f"{group}/")
                for spec in specs
                if spec.removeprefix("./").startswith(f"{group}/")
            )
            for group in GROUPS
        }

    @pytest.mark.parametrize(
        "specs",
        [
            ["functional/missing.spec.ts"],
            [f"functional/{FUNCTIONAL[0]}", "visual/dashboard/missing.spec.ts"],
            [f"functional/{FUNCTIONAL[0]}", "./functional/nowhere/x.spec.ts"],
        ],
        ids=["only", "second", "dot-slash"],
    )
    def test_a_missing_spec_stops_before_any_container(
        self, repo: Repo, stubs: Stubs, tmp_path: Path, specs: list[str]
    ) -> None:
        result = playwright_ci(repo, stubs, tmp_path, *specs)

        assert result.code == 2, result.lines
        assert f"Spec not found: {specs[-1]}" in result.lines
        assert container_runs(stubs) == []
        assert stubs.calls(STACK) == []

    @pytest.mark.parametrize(
        ("specs", "unpicked"),
        [
            (["functional/orphan/o.spec.ts"], ["functional/orphan/o.spec.ts"]),
            (
                [f"functional/{FUNCTIONAL[0]}", "visual/lists/v-orphan.spec.ts"],
                ["visual/lists/v-orphan.spec.ts"],
            ),
            (
                ["./functional/orphan/o.spec.ts", f"functional/{FUNCTIONAL[1]}"],
                ["./functional/orphan/o.spec.ts"],
            ),
            (
                [
                    "visual/lists/v-orphan.spec.ts",
                    f"functional/{FUNCTIONAL[0]}",
                    "functional/orphan/o.spec.ts",
                ],
                ["visual/lists/v-orphan.spec.ts", "functional/orphan/o.spec.ts"],
            ),
            (["functional/area1/fixture.json"], ["functional/area1/fixture.json"]),
            (["helpers/config.ts"], ["helpers/config.ts"]),
            (
                [f"integration/{INTEGRATION[0]}", "integration/http/http-plugin/o.spec.ts"],
                ["integration/http/http-plugin/o.spec.ts"],
            ),
            (
                ["./integration/http/http-plugin/o.spec.ts", f"integration/{INTEGRATION[1]}"],
                ["./integration/http/http-plugin/o.spec.ts"],
            ),
            (
                [f"integration/{INTEGRATION[0]}", f"integration/{FUNCTIONAL[0]}"],
                [f"integration/{FUNCTIONAL[0]}"],
            ),
        ],
        ids=[
            "functional",
            "visual",
            "dot-slash",
            "two-in-order",
            "not-a-spec",
            "outside",
            "integration",
            "integration-dot-slash",
            "a-name-of-another-group",
        ],
    )
    def test_a_spec_no_config_picks_up_stops_before_any_container(
        self,
        repo: Repo,
        stubs: Stubs,
        tmp_path: Path,
        specs: list[str],
        unpicked: list[str],
    ) -> None:
        for rel in (
            "functional/orphan/o.spec.ts",
            "visual/lists/v-orphan.spec.ts",
            "functional/area1/fixture.json",
            "helpers/config.ts",
            "integration/http/http-plugin/o.spec.ts",
            f"integration/{FUNCTIONAL[0]}",
        ):
            repo.write(f"tests/e2e/{rel}", ["// not in any config"])

        result = playwright_ci(repo, stubs, tmp_path, *specs)

        assert result.code == 2, result.lines
        reported = [
            line for line in result.lines if line.startswith("Not in any Playwright config:")
        ]
        assert reported == [f"Not in any Playwright config: {spec}" for spec in unpicked]
        assert not [line for line in result.lines if line.startswith("Spec not found:")]
        assert container_runs(stubs) == []
        assert stubs.calls(STACK) == []

    def test_a_failed_shard_fails_the_run(self, repo: Repo, stubs: Stubs, tmp_path: Path) -> None:
        specs = [f"functional/{FUNCTIONAL[0]}", f"functional/{FUNCTIONAL[1]}"]

        result = playwright_ci(repo, stubs, tmp_path, *specs, STUB_FAIL="shard-2")

        assert result.code == 1, result.lines


def shard_values(stubs: Stubs, name: str) -> set[str | None]:
    """The values every shard container gets for one variable, None when it is not passed."""
    return {env_value(call, name) for call in container_runs(stubs)}


def shard_folders(repo: Repo) -> list[Path]:
    return sorted((repo.root / "ci-output" / "e2e-artifacts").glob("shard-*/"))


def planned_tests(repo: Repo) -> int:
    """The test count of every shard's plan together."""
    files = [folder / "plan-tests.txt" for folder in shard_folders(repo)]
    return sum(int(file.read_text(encoding="utf-8")) for file in files if file.is_file())


def planned_files(repo: Repo) -> dict[str, list[str]]:
    """The files every shard plans together, by group; the empty-db files count as visual."""
    kinds = {name: (name,) for name in GROUPS} | {"visual": ("visual", "empty-db")}
    found: dict[str, list[str]] = {}
    for group, names in kinds.items():
        plans = [folder / f"plan-{name}.txt" for folder in shard_folders(repo) for name in names]
        files = [file for plan in plans if plan.is_file() for file in file_lines(plan)]
        found[group] = sorted(files)
    return found


class TestGroupRun:
    """A group name runs that whole group and no other one."""

    @pytest.mark.parametrize("group", GROUPS)
    def test_each_shard_gets_the_group_and_no_spec_list(
        self, repo: Repo, stubs: Stubs, tmp_path: Path, group: str
    ) -> None:
        result = playwright_ci(repo, stubs, tmp_path, group)

        assert result.code == 0, result.lines
        assert shard_values(stubs, "WAVE_E2E_GROUPS") == {group}
        assert shard_values(stubs, "WAVE_E2E_SPECS") == {None}

    @pytest.mark.parametrize("group", GROUPS)
    def test_the_plan_holds_only_the_group(
        self, repo: Repo, stubs: Stubs, tmp_path: Path, group: str
    ) -> None:
        result = playwright_ci(repo, stubs, tmp_path, group)

        assert result.code == 0, result.lines
        assert planned_tests(repo) == len(GROUPS[group])
        expected = {name: sorted(files) if name == group else [] for name, files in GROUPS.items()}
        assert planned_files(repo) == expected

    @pytest.mark.parametrize("group", GROUPS)
    def test_the_log_names_the_group(
        self, repo: Repo, stubs: Stubs, tmp_path: Path, group: str
    ) -> None:
        result = playwright_ci(repo, stubs, tmp_path, group)

        named = [line for line in result.lines if line.startswith("Specs: ")]
        assert named == [f"Specs: the {group} group"]

    @pytest.mark.parametrize("group", GROUPS)
    def test_the_shards_are_numbered_up_to_8(
        self, repo: Repo, stubs: Stubs, tmp_path: Path, group: str
    ) -> None:
        playwright_ci(repo, stubs, tmp_path, group)

        count = len(container_runs(stubs))
        assert count in range(1, 9)
        assert shard_values(stubs, "SHARD_TOTAL") == {str(count)}
        assert shard_values(stubs, "SHARD_INDEX") == {str(n) for n in range(1, count + 1)}

    def test_a_group_with_enough_files_uses_8_shards(
        self, repo: Repo, stubs: Stubs, tmp_path: Path
    ) -> None:
        result = playwright_ci(repo, stubs, tmp_path, "functional")

        assert result.code == 0, result.lines
        assert len(container_runs(stubs)) == 8

    def test_the_shard_count_can_be_set(self, repo: Repo, stubs: Stubs, tmp_path: Path) -> None:
        result = playwright_ci(repo, stubs, tmp_path, "functional", WAVE_E2E_N_SHARDS="2")

        assert result.code == 0, result.lines
        assert len(container_runs(stubs)) == 2
        assert planned_tests(repo) == len(FUNCTIONAL)

    def test_the_progress_counts_only_the_group(
        self, repo: Repo, stubs: Stubs, tmp_path: Path
    ) -> None:
        result = playwright_ci(
            repo,
            stubs,
            tmp_path,
            "visual",
            WAVE_E2E_N_SHARDS="1",
            WAVE_CI_PROGRESS_SECONDS="1",
            STUB_SHARD_SECONDS="3",
            STUB_STARTED="1",
        )

        assert result.code == 0, result.lines
        assert "Progress: shard 1/1 50%" in result.lines

    def test_full_names_no_group_and_plans_every_test(
        self, repo: Repo, stubs: Stubs, tmp_path: Path
    ) -> None:
        result = playwright_ci(repo, stubs, tmp_path, FULL)

        assert result.code == 0, result.lines
        assert shard_values(stubs, "WAVE_E2E_GROUPS") == {None}
        assert planned_tests(repo) == sum(len(files) for files in GROUPS.values())
        assert planned_files(repo) == {name: sorted(files) for name, files in GROUPS.items()}

    @pytest.mark.parametrize("group", GROUPS)
    def test_a_group_runs_without_a_weights_file(
        self, repo: Repo, stubs: Stubs, tmp_path: Path, group: str
    ) -> None:
        (repo.root / WEIGHTS).unlink()

        result = playwright_ci(repo, stubs, tmp_path, group)

        assert result.code == 0, result.lines
        assert shard_values(stubs, "WAVE_E2E_GROUPS") == {group}

    @pytest.mark.parametrize("group", GROUPS)
    def test_a_failed_shard_fails_the_group_run(
        self, repo: Repo, stubs: Stubs, tmp_path: Path, group: str
    ) -> None:
        result = playwright_ci(repo, stubs, tmp_path, group, STUB_FAIL="shard-1")

        assert result.code == 1, result.lines
        assert failed_reason(result, NUMBER) == "shards failed: 1"

    @pytest.mark.parametrize(
        "words",
        [
            ["functional", "visual"],
            ["visual", "integration"],
            ["integration", "integration"],
            ["visual", FULL],
            ["functional", f"functional/{FUNCTIONAL[0]}"],
            ["integration", f"integration/{INTEGRATION[0]}"],
            ["visual", "visual/lists/v-list-01.spec.ts"],
        ],
        ids=" ".join,
    )
    def test_a_group_name_with_another_argument_is_a_usage_error(
        self, repo: Repo, stubs: Stubs, tmp_path: Path, words: list[str]
    ) -> None:
        result = playwright_ci(repo, stubs, tmp_path, *words)

        assert result.code == 2, result.lines
        assert [line for line in result.lines if line.startswith("Usage: ")], result.lines
        assert stubs.calls() == []


# What a run with the stack asks of e2e-stack.sh, in order.
UP_AND_DOWN = [["up", "--wait"], ["down"]]
# A run that holds integration specs, and the group its shards get.
WITH_STACK: list[tuple[list[str], str | None]] = [
    ([FULL], None),
    (["integration"], "integration"),
    ([f"integration/{INTEGRATION[0]}"], None),
    ([f"./integration/{INTEGRATION[0]}"], None),
    ([f"functional/{FUNCTIONAL[0]}", f"integration/{INTEGRATION[1]}"], None),
    (["visual/lists/v-list-01.spec.ts", f"./integration/{INTEGRATION[2]}"], None),
    ([f"integration/{INTEGRATION[1]}", f"functional/{FUNCTIONAL[0]}"], None),
]
WITH_STACK_IDS = ["full", "group", "spec", "dot-slash", "with-functional", "with-visual", "first"]
# A run that holds none, and the group its shards get.
WITHOUT_STACK: list[tuple[list[str], str | None]] = [
    (["functional"], "functional"),
    (["visual"], "visual"),
    ([f"functional/{FUNCTIONAL[0]}"], None),
    (["./visual/lists/v-list-01.spec.ts"], None),
    ([f"./functional/{FUNCTIONAL[0]}", "visual/dashboard/v-dash-01.spec.ts"], None),
]
WITHOUT_STACK_IDS = ["functional-group", "visual-group", "functional", "visual", "both"]


class TestServiceStack:
    """The service stack runs only for a run that holds integration specs."""

    @pytest.mark.parametrize("fail", ["", "shard-1"], ids=["green", "failing-shard"])
    @pytest.mark.parametrize(("words", "group"), WITH_STACK, ids=WITH_STACK_IDS)
    def test_a_run_with_integration_specs_starts_and_stops_the_stack(
        self,
        repo: Repo,
        stubs: Stubs,
        tmp_path: Path,
        words: list[str],
        group: str | None,
        fail: str,
    ) -> None:
        result = playwright_ci(repo, stubs, tmp_path, *words, STUB_FAIL=fail)

        assert result.code == (1 if fail else 0), result.lines
        assert [call.args for call in stubs.calls(STACK)] == UP_AND_DOWN
        assert shard_values(stubs, "WAVE_E2E_SERVICES") == {"1"}
        assert shard_values(stubs, "WAVE_E2E_GROUPS") == {group}
        assert NO_STACK not in result.lines

    @pytest.mark.parametrize("words", [["integration"], [FULL]], ids=["group", "full"])
    def test_the_stack_is_up_before_the_first_shard_and_down_after_the_last(
        self, repo: Repo, stubs: Stubs, tmp_path: Path, words: list[str]
    ) -> None:
        playwright_ci(repo, stubs, tmp_path, *words)

        order = [
            " ".join(call.args) if call.tool == STACK else "shard"
            for call in stubs.calls()
            if call.tool in (STACK, RUN_SHARD_SCRIPT)
        ]
        services = {c.env.get("WAVE_E2E_SERVICES") for c in stubs.calls(RUN_SHARD_SCRIPT)}
        assert order == ["up --wait", *["shard"] * (len(order) - 2), "down"]
        assert services == {"1"}

    @pytest.mark.parametrize("fail", ["", "shard-1"], ids=["green", "failing-shard"])
    @pytest.mark.parametrize(("words", "group"), WITHOUT_STACK, ids=WITHOUT_STACK_IDS)
    def test_a_run_without_integration_specs_never_calls_the_stack(
        self,
        repo: Repo,
        stubs: Stubs,
        tmp_path: Path,
        words: list[str],
        group: str | None,
        fail: str,
    ) -> None:
        result = playwright_ci(repo, stubs, tmp_path, *words, STUB_FAIL=fail)

        assert result.code == (1 if fail else 0), result.lines
        assert stubs.calls(STACK) == []
        assert shard_values(stubs, "WAVE_E2E_SERVICES") == {"0"}
        assert shard_values(stubs, "WAVE_E2E_GROUPS") == {group}
        assert result.lines.count(NO_STACK) == 1

    @pytest.mark.parametrize(
        "words",
        [["functional"], ["visual"], [f"functional/{FUNCTIONAL[0]}"]],
        ids=["functional-group", "visual-group", "list"],
    )
    def test_a_failed_image_build_stops_such_a_run_and_no_stack_starts(
        self, repo: Repo, stubs: Stubs, tmp_path: Path, words: list[str]
    ) -> None:
        store_podman(stubs)

        result = playwright_ci(repo, stubs, tmp_path, *words, **FAILED_BUILD)

        assert result.code == 2, result.lines
        assert failed_reason(result, NUMBER) == NO_E2E_IMAGE
        assert stubs.calls(STACK) == []
        assert container_runs(stubs) == []

    @pytest.mark.parametrize(
        "words",
        [["functional"], ["visual"], [f"functional/{FUNCTIONAL[0]}"]],
        ids=["functional-group", "visual-group", "list"],
    )
    def test_such_a_run_passes_when_the_stack_cannot_start(
        self, repo: Repo, stubs: Stubs, tmp_path: Path, words: list[str]
    ) -> None:
        result = playwright_ci(repo, stubs, tmp_path, *words, STUB_FAIL=STACK)

        assert result.code == 0, result.lines
        assert shard_values(stubs, "WAVE_E2E_SERVICES") == {"0"}

    @pytest.mark.parametrize(
        "words", [["integration"], [f"integration/{INTEGRATION[0]}"]], ids=["group", "list"]
    )
    def test_a_stack_that_does_not_start_stops_an_integration_run(
        self, repo: Repo, stubs: Stubs, tmp_path: Path, words: list[str]
    ) -> None:
        result = playwright_ci(repo, stubs, tmp_path, *words, STUB_FAIL=STACK)

        assert result.code == 1, result.lines
        assert failed_reason(result, NUMBER) == "the service stack did not start"
        assert container_runs(stubs) == []


class TestSummary:
    """The end of a run counts and names all three groups."""

    @pytest.mark.parametrize(
        "groups",
        [["functional", "integration", "visual"], ["integration"], ["integration", "visual"]],
        ids="-".join,
    )
    def test_the_total_sums_the_reports_of_every_group(
        self, repo: Repo, stubs: Stubs, tmp_path: Path, groups: list[str]
    ) -> None:
        specs = [f"functional/{FUNCTIONAL[0]}", f"functional/{FUNCTIONAL[1]}"]

        result = playwright_ci(repo, stubs, tmp_path, *specs, STUB_REPORTS=",".join(groups))

        pattern = r"Total Playwright tests run: (\d+) \(across 2 shards\)"
        totals = [int(n) for n in re.findall(pattern, "\n".join(result.lines))]
        assert totals == [2 * sum(REPORT_TOTALS[group] for group in groups)], result.lines

    def test_the_shard_timings_name_no_pair_of_groups(
        self, repo: Repo, stubs: Stubs, tmp_path: Path
    ) -> None:
        result = playwright_ci(
            repo,
            stubs,
            tmp_path,
            f"functional/{FUNCTIONAL[0]}",
            STUB_SUMMARY="1",
            WAVE_E2E_SHOW_SHARD_TIMINGS="1",
        )

        (title,) = [line for line in result.lines if "Per-shard timings" in line]
        assert {group for group in GROUPS if group in title} in (set(), set(GROUPS)), title


class TestNoBranchNameCheck:
    """The local Playwright CI runs no branch name check."""

    def test_the_branch_name_check_does_not_run(
        self, repo: Repo, stubs: Stubs, tmp_path: Path
    ) -> None:
        result = playwright_ci(repo, stubs, tmp_path, f"functional/{FUNCTIONAL[0]}")

        assert result.code == 0, result.lines
        assert stubs.calls(gate_path(1)) == []

    def test_the_full_run_does_not_run_it_either(
        self, repo: Repo, stubs: Stubs, tmp_path: Path
    ) -> None:
        result = playwright_ci(repo, stubs, tmp_path, FULL)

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

        result = playwright_ci(
            repo, stubs, tmp_path, f"functional/{FUNCTIONAL[0]}", STUB_FAIL="branch"
        )

        assert result.code == 0, result.lines
        assert len(container_runs(stubs)) == 1


class TestProgress:
    """One progress line with every shard's share."""

    def test_the_progress_line_names_every_shard(
        self, repo: Repo, stubs: Stubs, tmp_path: Path
    ) -> None:
        specs = [f"functional/{rel}" for rel in FUNCTIONAL[:3]]

        result = playwright_ci(
            repo, stubs, tmp_path, *specs, WAVE_CI_PROGRESS_SECONDS="1", STUB_SHARD_SECONDS="3"
        )

        assert result.code == 0, result.lines
        pattern = re.compile(
            r"^Progress: shard 1/3 (100|[1-9]?[0-9])%, shard 2/3 (100|[1-9]?[0-9])%,"
            r" shard 3/3 (100|[1-9]?[0-9])%$"
        )
        progress = [line for line in result.lines if line.startswith("Progress:")]
        assert progress, result.lines
        for line in progress:
            assert pattern.match(line), line


class TestLog:
    """The artifacts go under ci-output/."""

    def test_each_shard_writes_its_artifacts_under_ci_output(
        self, repo: Repo, stubs: Stubs, tmp_path: Path
    ) -> None:
        specs = [f"functional/{FUNCTIONAL[0]}", f"functional/{FUNCTIONAL[1]}"]

        playwright_ci(repo, stubs, tmp_path, *specs)

        artifacts = repo.root / "ci-output" / "e2e-artifacts"
        for call in container_runs(stubs):
            index = env_value(call, "SHARD_INDEX")
            mounted = {inside: Path(host) for inside, host in volumes(call).items()}
            assert artifacts / f"shard-{index}" in mounted.values(), call.args


# A green run with progress lines, one stopped inside the default interval, and a red run.
STOP_CASES = [
    {"WAVE_CI_PROGRESS_SECONDS": "1", "STUB_SHARD_SECONDS": "2"},
    {"STUB_SHARD_SECONDS": "1"},
    {"WAVE_CI_PROGRESS_SECONDS": "1", "STUB_SHARD_SECONDS": "2", "STUB_FAIL": "shard-1"},
]
STOP_IDS = ["progress-lines", "default-interval", "failing-shard"]
# The shell reports a killed job only when it reaps it in time, so one run can miss the line.
STOP_RUNS = 3


class TestProgressLoopStops:
    """Stopping the progress loop prints no shell job report such as a bare Terminated line."""

    @pytest.mark.parametrize("extra", STOP_CASES, ids=STOP_IDS)
    def test_no_terminated_line_is_printed_or_logged(
        self, repo: Repo, stubs: Stubs, tmp_path: Path, extra: dict[str, str]
    ) -> None:
        reported = []
        for _ in range(STOP_RUNS):
            result = playwright_ci(repo, stubs, tmp_path, f"functional/{FUNCTIONAL[0]}", **extra)
            paths = log_paths(result)
            logged = file_lines(Path(paths[0])) if paths else []
            reported += terminated(result.lines + logged)

        assert reported == []


# The last run's artifacts, relative to ci-output/e2e-artifacts/, with their contents.
LAST_RUN = {
    "steps.log": "Vite build (shared)              12s",
    "shard-1.log": "[1/3] a test of the last run",
    "shard-1/functional-report.json": '{"stats": {"expected": 3}}',
    "shard-2/visual-results/v-dash-01.png": "not really a picture",
}


def seed_last_run(repo: Repo) -> Path:
    artifacts = repo.root / "ci-output" / "e2e-artifacts"
    for rel, text in LAST_RUN.items():
        repo.write(f"ci-output/e2e-artifacts/{rel}", [text])
    return artifacts


def artifact_files(artifacts: Path) -> dict[str, str]:
    """Every file under the artifacts folder, by its relative path, with its contents."""
    return {
        path.relative_to(artifacts).as_posix(): path.read_text(encoding="utf-8").rstrip("\n")
        for path in sorted(artifacts.rglob("*"))
        if path.is_file()
    }


class TestABadSpecListKeepsTheLastRun:
    """Every listed spec is checked before anything is deleted, so the last run's artifacts stay."""

    @pytest.mark.parametrize(
        "specs",
        [
            ["functional/missing.spec.ts"],
            [f"functional/{FUNCTIONAL[0]}", "visual/dashboard/missing.spec.ts"],
            [f"functional/{FUNCTIONAL[0]}", "./functional/nowhere/x.spec.ts"],
        ],
        ids=["only", "second", "dot-slash"],
    )
    def test_a_missing_spec_leaves_the_artifacts_untouched(
        self, repo: Repo, stubs: Stubs, tmp_path: Path, specs: list[str]
    ) -> None:
        artifacts = seed_last_run(repo)

        playwright_ci(repo, stubs, tmp_path, *specs)

        assert artifact_files(artifacts) == LAST_RUN

    @pytest.mark.parametrize(
        "specs",
        [
            ["functional/orphan/o.spec.ts"],
            [f"functional/{FUNCTIONAL[0]}", "visual/lists/v-orphan.spec.ts"],
            ["./functional/orphan/o.spec.ts", f"functional/{FUNCTIONAL[1]}"],
            ["helpers/config.ts"],
        ],
        ids=["functional", "visual", "dot-slash", "outside"],
    )
    def test_a_spec_no_config_picks_up_leaves_the_artifacts_untouched(
        self, repo: Repo, stubs: Stubs, tmp_path: Path, specs: list[str]
    ) -> None:
        for rel in ("functional/orphan/o.spec.ts", "visual/lists/v-orphan.spec.ts"):
            repo.write(f"tests/e2e/{rel}", ["// not in any config"])
        repo.write("tests/e2e/helpers/config.ts", ["// not a spec"])
        artifacts = seed_last_run(repo)

        playwright_ci(repo, stubs, tmp_path, *specs)

        assert artifact_files(artifacts) == LAST_RUN

    def test_a_missing_spec_and_one_no_config_picks_up_keep_the_artifacts_too(
        self, repo: Repo, stubs: Stubs, tmp_path: Path
    ) -> None:
        repo.write("tests/e2e/functional/orphan/o.spec.ts", ["// not in any config"])
        artifacts = seed_last_run(repo)

        playwright_ci(
            repo, stubs, tmp_path, "functional/orphan/o.spec.ts", "functional/missing.spec.ts"
        )

        assert artifact_files(artifacts) == LAST_RUN

    def test_a_missing_spec_still_stops_with_exit_2(
        self, repo: Repo, stubs: Stubs, tmp_path: Path
    ) -> None:
        seed_last_run(repo)

        result = playwright_ci(repo, stubs, tmp_path, "functional/missing.spec.ts")

        assert result.code == 2, result.lines

    def test_a_spec_no_config_picks_up_still_stops_with_exit_2(
        self, repo: Repo, stubs: Stubs, tmp_path: Path
    ) -> None:
        repo.write("tests/e2e/functional/orphan/o.spec.ts", ["// not in any config"])
        seed_last_run(repo)

        result = playwright_ci(repo, stubs, tmp_path, "functional/orphan/o.spec.ts")

        assert result.code == 2, result.lines

    @pytest.mark.parametrize(
        "specs",
        [[f"functional/{FUNCTIONAL[0]}"], [FULL], ["visual"]],
        ids=["list", "full", "group"],
    )
    def test_a_good_run_replaces_the_last_run(
        self, repo: Repo, stubs: Stubs, tmp_path: Path, specs: list[str]
    ) -> None:
        artifacts = seed_last_run(repo)

        playwright_ci(repo, stubs, tmp_path, *specs)

        assert not set(LAST_RUN.items()) & set(artifact_files(artifacts).items())


# podman whose `ps` lists the leftover shard containers that STUB_LEFTOVER names, comma separated.
PODMAN_WITH_LEFTOVERS = (
    """
if ARGS[:1] == ["ps"] and os.environ.get("STUB_LEFTOVER"):
    print("\\n".join(os.environ["STUB_LEFTOVER"].split(",")))
    sys.exit(0)
"""
    + PODMAN_BODY
)


class TestLeftoverContainers:
    """Every leftover shard container is removed, each id its own argument."""

    @pytest.mark.parametrize(
        "ids",
        [["0a1b2c3d4e5f"], ["0a1b2c3d4e5f", "9f8e7d6c5b4a"], ["aaa111", "bbb222", "ccc333"]],
        ids=["one", "two", "three"],
    )
    def test_each_leftover_container_is_removed(
        self, repo: Repo, stubs: Stubs, tmp_path: Path, ids: list[str]
    ) -> None:
        stubs.tool("podman", PODMAN_WITH_LEFTOVERS)

        playwright_ci(
            repo, stubs, tmp_path, f"functional/{FUNCTIONAL[0]}", STUB_LEFTOVER=",".join(ids)
        )

        removals = [c.args for c in stubs.calls("podman") if c.args[:1] == ["rm"]]
        assert removals, stubs.calls("podman")
        for args in removals:
            assert args == ["rm", "-f", *ids]


# npm: `npm ci` in tests/e2e installs the Playwright CLI, as the real install does.
NPM_INSTALLS = """
if ARGS == ["ci"] and os.getcwd().rstrip("/").endswith(os.path.join("tests", "e2e")):
    target = os.path.join(os.getcwd(), "node_modules", ".bin", "playwright")
    os.makedirs(os.path.dirname(target), exist_ok=True)
    shutil.copy2(os.environ["STUB_PLAYWRIGHT"], target)
sys.exit(0)
"""

# npx: with no local package there is no Playwright to run; every other call works as usual.
NPX_FINDS_NOTHING = (
    """
if ARGS[:1] == ["playwright"]:
    sys.exit(1)
"""
    + NODE_BODY
)


@pytest.fixture
def no_e2e_packages(repo: Repo, stubs: Stubs) -> Path:
    """The E2E packages are not installed; npm ci installs the Playwright CLI."""
    shutil.rmtree(repo.root / "tests" / "e2e" / "node_modules")
    fake = stubs.bin.parent / "fake-playwright"
    stubs.file(fake, "playwright", FAKE_PLAYWRIGHT.format(configs=CONFIGS))
    stubs.tool("npm", "import shutil\n" + NPM_INSTALLS)
    stubs.tool("npx", NPX_FINDS_NOTHING)
    return fake


def test_a_clone_without_e2e_packages_installs_them_before_the_plan(
    repo: Repo, stubs: Stubs, tmp_path: Path, no_e2e_packages: Path
) -> None:
    env = stub_env(tmp_path, stubs, STUB_PLAYWRIGHT=str(no_e2e_packages))

    result = run(repo, [str(repo.root / SCRIPT), f"functional/{FUNCTIONAL[0]}"], env, timeout=50)

    installs = [c for c in stubs.calls("npm") if c.args == ["ci"] and c.cwd.endswith("tests/e2e")]
    assert installs, result.lines
    assert result.code == 0, result.lines
    assert "15 Playwright: passed" in result.lines
