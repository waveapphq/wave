"""Tests for scripts/e2e/run-e2e-shard.sh over a fake Playwright that knows the three configs."""

import json
from dataclasses import dataclass
from pathlib import Path

import pytest

from tests.scripts.script_support import (
    Repo,
    Run,
    Stubs,
    copy_from_clone,
    file_lines,
    read_json,
    run,
    stub_env,
)

SCRIPT = "scripts/e2e/run-e2e-shard.sh"
PLANNER = "scripts/e2e/e2e-shard-plan.mjs"
WEIGHTS = "tests/e2e/shard-weights.json"
EMPTY_DB = "empty-db-dark"
FIXTURE = "fixture-dark"
WORKFLOW = "visual-workflow"
# File -> (weight, project).
FUNCTIONAL = {"a.spec.ts": (30.0, "functional-workflow")}
INTEGRATION = {"http/http-plugin/i1.spec.ts": (25.0, "integration-dark")}
VISUAL = {
    "dashboard/e1.spec.ts": (20.0, EMPTY_DB),
    "lists/e2.spec.ts": (1.0, EMPTY_DB),
    "workbench/w1.spec.ts": (40.0, WORKFLOW),
    "lists/n1.spec.ts": (4.0, FIXTURE),
}
EMPTY_DB_FILES = [file for file, (_w, project) in VISUAL.items() if project == EMPTY_DB]
OTHER_VISUAL = [file for file in VISUAL if file not in EMPTY_DB_FILES]
# The groups in run order, each with its files.
GROUPS = {"functional": FUNCTIONAL, "integration": INTEGRATION, "visual": VISUAL}
CONFIG_OF = {
    "functional": "playwright.functional.config.ts",
    "integration": "playwright.integration.config.ts",
    "visual": "playwright.config.ts",
}
PROJECTS_OF = {
    "functional": ["functional-destructive", "functional-workflow", "functional-dark"],
    "integration": ["integration-destructive", "integration-workflow", "integration-dark"],
    "visual": [EMPTY_DB, FIXTURE, WORKFLOW],
}
ALL_SPECS = [f"{group}/{file}" for group, files in GROUPS.items() for file in files]
# The compose services a shard waits for, by the name of their ready line.
SERVICES = [
    "ssh-stack",
    "ssh-stack-no-sftp",
    "ssh-stack-no-fwd",
    "http-echo",
    "tls-lab",
    "http-proxy",
    "netcat-echo",
]
SUMMARY_KEYS = [
    "shard",
    "functional_seconds",
    "functional_exit",
    "integration_seconds",
    "integration_exit",
    "visual_seconds",
    "visual_exit",
]

# Refuses a config it does not know and a project the config does not have, as Playwright does.
FAKE_PLAYWRIGHT = """
configs = {configs!r}
named = [a.removeprefix("--config=") for a in ARGS if a.startswith("--config=")]
config = named[-1] if named else "playwright.config.ts"
if config not in configs:
    print("Error: " + config + " does not exist")
    sys.exit(1)
group, projects, files = configs[config]
for arg in ARGS:
    name = arg.removeprefix("--project=")
    if name != arg and name not in projects:
        print('Error: Project(s) "' + name + '" not found.')
        sys.exit(1)
if "--list" in ARGS:
    specs = [{{"file": f, "tests": [{{"projectName": p}}]}} for f, p in files.items()]
    print(json.dumps({{"suites": [{{"specs": specs, "suites": []}}]}}))
    sys.exit(0)
store = os.path.join(os.environ["TMPDIR"], "wave-shard-data")
left = sorted(os.listdir(store))
with open(os.path.join(store, "left-by-" + group), "w", encoding="utf-8"):
    pass
locked = os.path.join(store, "testdata-" + group)
os.makedirs(locked, exist_ok=True)
with open(os.path.join(locked, "data.csv"), "w", encoding="utf-8"):
    pass
os.chmod(os.path.join(locked, "data.csv"), 0o400)
os.chmod(locked, 0o500)
print("cwd of " + group + ": " + os.getcwd())
with open(os.environ["PLAYWRIGHT_JSON_OUTPUT_NAME"], "w", encoding="utf-8") as report:
    json.dump({{"group": group}}, report)
folder = os.path.dirname(os.environ["PLAYWRIGHT_JSON_OUTPUT_NAME"])
with open(os.path.join(folder, "left-for-" + group + ".json"), "w", encoding="utf-8") as seen:
    json.dump(left, seen)
sys.exit(1 if group in FAIL else 0)
"""

# A clock that moves 10 seconds with every recorded call, so a wait of 60 seconds is short.
FAST_DATE = """
with open(os.environ["STUB_LOG"], encoding="utf-8") as calls:
    now = 10 * len(calls.readlines())
print(now if ARGS == ["+%s"] else "00:00:00.000")
"""

# A backend that runs until it is stopped; it notes its own PID and the backends that still run.
LIVE_POETRY = """
import signal
import time

def stop(*_):
    time.sleep(0.5)
    sys.exit(0)


signal.signal(signal.SIGTERM, stop)
notes = os.path.join(os.environ["TMPDIR"], "backends.txt")
running = []
if os.path.exists(notes):
    with open(notes, encoding="utf-8") as found:
        for pid in found.read().split():
            try:
                os.kill(int(pid), 0)
                running.append(pid)
            except ProcessLookupError:
                pass
with open(notes, "a", encoding="utf-8") as found:
    print(os.getpid(), file=found)
with open(os.path.join(os.environ["TMPDIR"], "beside.txt"), "a", encoding="utf-8") as beside:
    print(len(running), file=beside)
for _ in range(600):
    time.sleep(0.1)
"""

# A URL answers once the last started backend has noted itself.
CURL_WHEN_STARTED = """
with open(os.environ["STUB_LOG"], encoding="utf-8") as calls:
    started = [line for line in calls if '"uvicorn"' in line]
notes = os.path.join(os.environ["TMPDIR"], "beside.txt")
noted = []
if os.path.exists(notes):
    with open(notes, encoding="utf-8") as found:
        noted = found.read().split()
sys.exit(0 if started and len(noted) == len(started) else 1)
"""

# Writes one line for each backend that starts, then runs until it is stopped.
LOGGING_POETRY = f"""
print("a backend started", flush=True)
{LIVE_POETRY}"""

# No config can be written once a backend was started.
CONFIG_ONCE = """
with open(os.environ["STUB_LOG"], encoding="utf-8") as calls:
    started = [line for line in calls if '"uvicorn"' in line]
if started:
    print("no key for a second config", file=sys.stderr)
    sys.exit(1)
"""

# No backend answers once a second one was started.
CURL_FIRST_BACKEND_ONLY = """
with open(os.environ["STUB_LOG"], encoding="utf-8") as calls:
    started = [line for line in calls if '"uvicorn"' in line]
sys.exit(1 if len(started) > 1 else 0)
"""

# Writes every plan file but the integration one.
PLANNER_WITHOUT_INTEGRATION = """
import { writeFileSync } from 'node:fs'
const folder = process.argv[process.argv.indexOf('--out-dir') + 1]
for (const name of ['functional', 'visual', 'empty-db', 'tests']) {
  writeFileSync(`${folder}/plan-${name}.txt`, '')
}
"""


@dataclass
class Shard:
    """One shard run in a tree that stands for the container's workspace."""

    repo: Repo
    stubs: Stubs
    tmp_path: Path

    @property
    def artifacts(self) -> Path:
        return self.tmp_path / "artifacts"

    def run(self, index: int = 1, total: int = 1, **extra: str) -> Run:
        env = stub_env(
            self.tmp_path,
            self.stubs,
            SHARD_INDEX=str(index),
            SHARD_TOTAL=str(total),
            ARTIFACTS_DIR=str(self.artifacts),
            **extra,
        )
        return run(self.repo, ["bash", str(self.repo.root / SCRIPT)], env)

    def test_runs(self) -> list[list[str]]:
        """The arguments of every Playwright run that is no listing."""
        calls = [call.args for call in self.stubs.calls("playwright")]
        return [args for args in calls if "--list" not in args]

    def phases(self) -> list[str]:
        """The group of every Playwright run, in order."""
        return [group_of(args) for args in self.test_runs()]

    def visual_runs(self) -> list[list[str]]:
        """The arguments of every run that is of no other group."""
        others = ("functional", "integration")
        return [args for args in self.test_runs() if group_of(args) not in others]

    def visual_run(self) -> list[str]:
        """The arguments of the one visual run, or none when there is no such run."""
        found = self.visual_runs()
        return found[0] if len(found) == 1 else []

    def type_checks(self) -> list[list[str]]:
        return [call.args for call in self.stubs.calls("npm") if "type-check" in call.args]

    def reports(self) -> list[str]:
        """The groups that wrote a report, in run order."""
        return [g for g in GROUPS if (self.artifacts / f"{g}-report.json").is_file()]

    def left_for(self, group: str) -> list[str]:
        """What the data folder held when the group's run started."""
        return list(read_json(self.artifacts / f"left-for-{group}.json"))

    def starts(self) -> list[str]:
        """Each backend start and each Playwright run, in order."""
        found = []
        for call in self.stubs.calls():
            if call.tool == "poetry" and "uvicorn" in call.args:
                found.append("backend")
            elif call.tool == "playwright" and "--list" not in call.args:
                found.append(group_of(call.args))
        return found

    def summary(self) -> dict[str, str]:
        """The keys of summary.txt in their order, with their values."""
        pairs = [line.partition("=") for line in file_lines(self.artifacts / "summary.txt")]
        return {key: value for key, _, value in pairs}

    def stop_services(self) -> None:
        """No compose port is reachable, and a wait for one is short."""
        (self.repo.root / "net" / "10.0.2.2").rmdir()
        self.stubs.tool("date", FAST_DATE)

    def write_weights(self, visual: dict[str, float]) -> None:
        weights = {
            "functional": {f: w for f, (w, _p) in FUNCTIONAL.items()},
            "integration": {f: w for f, (w, _p) in INTEGRATION.items()},
            "visual": visual,
        }
        self.repo.write(WEIGHTS, [json.dumps(weights)])


def group_of(args: list[str]) -> str:
    """The group whose config a Playwright call names."""
    for group, config in CONFIG_OF.items():
        if f"--config={config}" in args:
            return group
    return "no config"


def projects(args: list[str]) -> list[str]:
    return sorted(a.removeprefix("--project=") for a in args if a.startswith("--project="))


def files(args: list[str]) -> list[str]:
    return [a for a in args if a.endswith(".spec.ts")]


def reachable(result: Run) -> list[str]:
    """The services a shard found reachable, in the order it waited for them."""
    return [line.split()[2] for line in result.lines if " reachable (" in line]


def waits(result: Run) -> list[str]:
    """The services a shard found reachable, each as `<name> (<host>:<port>)`."""
    lines = [line.split(" ", 2)[2] for line in result.lines if " reachable (" in line]
    return [line.replace(" reachable ", " ") for line in lines]


@pytest.fixture
def shard(tmp_path: Path) -> Shard:
    repo = Repo(tmp_path / "repo")
    for rel in (SCRIPT, PLANNER):
        copy_from_clone(repo, rel)
    # The container's mount and bash's network device become folders of the tree.
    path = repo.root / SCRIPT
    text = path.read_text(encoding="utf-8")
    text = text.replace("/workspace/", f"{repo.root}/").replace("/dev/tcp/", f"{repo.root}/net/")
    path.write_text(text, encoding="utf-8")
    (repo.root / "net" / "10.0.2.2").mkdir(parents=True)
    for folder in ("backend", "frontend", "tests/e2e"):
        (repo.root / folder).mkdir(parents=True, exist_ok=True)
    stubs = Stubs(tmp_path / "stubs")
    stubs.node_tools()
    stubs.poetry()
    stubs.tool("curl")
    stubs.script(repo, "scripts/e2e/e2e-config-with-key.sh")
    configs = {
        CONFIG_OF[group]: (group, PROJECTS_OF[group], {f: p for f, (_w, p) in specs.items()})
        for group, specs in GROUPS.items()
    }
    body = FAKE_PLAYWRIGHT.format(configs=configs)
    stubs.file(repo.root / "tests/e2e/node_modules/.bin/playwright", "playwright", body)
    made = Shard(repo, stubs, tmp_path)
    made.write_weights({f: w for f, (w, _p) in VISUAL.items()})
    return made


class TestProjects:
    """A visual run names no project, so each project of the config keeps its own files."""

    @pytest.mark.parametrize(
        "extra",
        [{}, {"WAVE_E2E_GROUPS": "visual"}, {"WAVE_E2E_SPECS": ",".join(ALL_SPECS)}],
        ids=["full", "group", "list"],
    )
    def test_a_planned_shard_runs_the_empty_db_files_first(
        self, shard: Shard, extra: dict[str, str]
    ) -> None:
        done = shard.run(**extra)

        assert done.code == 0, done.lines
        args = shard.visual_run()
        assert projects(args) == []
        assert "--no-deps" in args
        assert files(args) == [*EMPTY_DB_FILES, *OTHER_VISUAL]

    def test_a_planned_shard_that_does_not_own_the_empty_db_files(self, shard: Shard) -> None:
        shard.write_weights({f: 20.0 for f in VISUAL})

        done = [shard.run(index=k, total=4) for k in (1, 2, 3, 4)]

        assert [one.code for one in done] == [0, 0, 0, 0], [one.lines for one in done]
        visual = shard.visual_runs()
        assert sorted(f for args in visual for f in files(args)) == sorted(VISUAL)
        owners = [args for args in visual if set(files(args)) & set(EMPTY_DB_FILES)]
        assert len(owners) == 1
        assert files(owners[0])[:2] == EMPTY_DB_FILES
        assert len(visual) > 1
        for args in visual:
            assert projects(args) == []
            assert "--no-deps" in args

    def test_a_planned_shard_with_only_empty_db_files(self, shard: Shard) -> None:
        listed = ",".join(f"visual/{file}" for file in EMPTY_DB_FILES)

        done = shard.run(WAVE_E2E_SPECS=listed)

        assert done.code == 0, done.lines
        assert files(shard.visual_run()) == EMPTY_DB_FILES
        assert projects(shard.visual_run()) == []
        assert "--no-deps" in shard.visual_run()

    def test_a_listed_shard(self, shard: Shard) -> None:
        specs = (
            "functional/a.spec.ts,visual/dashboard/e1.spec.ts,visual/workbench/w1.spec.ts,"
            "visual/lists/n1.spec.ts"
        )

        done = shard.run(WAVE_E2E_SPECS=specs)

        assert done.code == 0, done.lines
        args = shard.visual_run()
        assert projects(args) == []
        assert "--no-deps" in args
        assert files(args) == ["dashboard/e1.spec.ts", *OTHER_VISUAL]

    @pytest.mark.parametrize(
        "file", ["lists/n1.spec.ts", "workbench/w1.spec.ts", "lists/e2.spec.ts"]
    )
    def test_a_targeted_shard(self, shard: Shard, file: str) -> None:
        done = shard.run(TARGET_VISUAL_SPECS=file)

        assert done.code == 0, done.lines
        assert projects(shard.visual_run()) == []
        assert "--no-deps" in shard.visual_run()
        assert files(shard.visual_run()) == [file]

    def test_a_shard_with_no_weights_file(self, shard: Shard) -> None:
        (shard.repo.root / WEIGHTS).unlink()

        done = shard.run(index=2, total=3)

        assert done.code == 0, done.lines
        assert projects(shard.visual_run()) == []
        assert "--shard=2/3" in shard.visual_run()


class TestPhases:
    """A shard runs functional, integration and visual in this order, each with its own config."""

    @pytest.mark.parametrize(
        "extra",
        [
            {},
            {"WAVE_E2E_SPECS": ",".join(reversed(ALL_SPECS))},
            {"WAVE_E2E_GROUPS": "visual,integration,functional"},
        ],
        ids=["full", "list", "every-group-named"],
    )
    def test_the_phases_run_in_order(self, shard: Shard, extra: dict[str, str]) -> None:
        done = shard.run(**extra)

        assert done.code == 0, done.lines
        assert shard.phases() == list(GROUPS)
        assert [sorted(files(args)) for args in shard.test_runs()] == [
            sorted(specs) for specs in GROUPS.values()
        ]

    def test_each_phase_has_its_own_report_and_output_folder(self, shard: Shard) -> None:
        done = shard.run()

        assert done.code == 0, done.lines
        assert shard.reports() == list(GROUPS)
        written = [read_json(shard.artifacts / f"{group}-report.json") for group in GROUPS]
        assert written == [{"group": group} for group in GROUPS]
        outputs = [a for args in shard.test_runs() for a in args if a.startswith("--output=")]
        assert outputs == [f"--output={shard.artifacts}/{group}-results" for group in GROUPS]

    def test_the_plan_of_a_full_shard_holds_every_group(self, shard: Shard) -> None:
        shard.run()

        planned = {
            name: [line for line in file_lines(shard.artifacts / f"plan-{name}.txt") if line]
            for name in ("functional", "integration", "visual", "empty-db")
            if (shard.artifacts / f"plan-{name}.txt").is_file()
        }
        assert planned == {
            "functional": list(FUNCTIONAL),
            "integration": list(INTEGRATION),
            "visual": OTHER_VISUAL,
            "empty-db": EMPTY_DB_FILES,
        }

    def test_a_list_with_no_file_of_a_group_skips_its_phase(self, shard: Shard) -> None:
        done = shard.run(WAVE_E2E_SPECS=",".join(f"integration/{f}" for f in INTEGRATION))

        assert done.code == 0, done.lines
        assert shard.phases() == ["integration"]
        assert shard.reports() == ["integration"]

    def test_a_plan_without_the_integration_file_stops_the_shard(self, shard: Shard) -> None:
        shard.repo.write(PLANNER, PLANNER_WITHOUT_INTEGRATION.splitlines())

        done = shard.run()

        assert done.code == 1, done.lines
        assert [line for line in done.lines if "planner wrote no plan-integration.txt" in line]
        assert shard.phases() == []

    @pytest.mark.parametrize(
        "extra", [{}, {"WAVE_E2E_GROUPS": "functional,visual"}], ids=["full", "two-groups"]
    )
    def test_a_shard_with_no_weights_file_takes_its_share_of_each_phase(
        self, shard: Shard, extra: dict[str, str]
    ) -> None:
        (shard.repo.root / WEIGHTS).unlink()
        expected = extra.get("WAVE_E2E_GROUPS", ",".join(GROUPS)).split(",")

        done = shard.run(index=2, total=3, **extra)

        assert done.code == 0, done.lines
        assert shard.phases() == expected
        assert shard.reports() == expected
        for args in shard.test_runs():
            assert "--shard=2/3" in args
            assert "--no-deps" not in args
            assert files(args) == []
            assert projects(args) == []


class TestGroups:
    """WAVE_E2E_GROUPS picks the phases that run; a phase it leaves out does nothing."""

    @pytest.mark.parametrize(
        "names",
        [
            ["functional"],
            ["integration"],
            ["visual"],
            ["functional", "integration"],
            ["functional", "visual"],
            ["integration", "visual"],
        ],
        ids=",".join,
    )
    def test_only_the_picked_phases_run_and_report(self, shard: Shard, names: list[str]) -> None:
        done = shard.run(WAVE_E2E_GROUPS=",".join(names))

        assert done.code == 0, done.lines
        assert shard.phases() == names
        assert shard.reports() == names

    def test_the_order_of_the_names_does_not_change_the_order_of_the_phases(
        self, shard: Shard
    ) -> None:
        done = shard.run(WAVE_E2E_GROUPS="visual,functional")

        assert done.code == 0, done.lines
        assert shard.phases() == ["functional", "visual"]

    @pytest.mark.parametrize("name", GROUPS)
    def test_the_plan_holds_only_the_picked_group(self, shard: Shard, name: str) -> None:
        done = shard.run(WAVE_E2E_GROUPS=name)

        assert done.code == 0, done.lines
        assert file_lines(shard.artifacts / "plan-tests.txt") == [str(len(GROUPS[name]))]

    @pytest.mark.parametrize("name", GROUPS)
    def test_the_shards_of_a_group_run_split_its_files(self, shard: Shard, name: str) -> None:
        done = [shard.run(index=k, total=2, WAVE_E2E_GROUPS=name) for k in (1, 2)]

        assert [one.code for one in done] == [0, 0], [one.lines for one in done]
        assert set(shard.phases()) == {name}
        assert sorted(f for args in shard.test_runs() for f in files(args)) == sorted(GROUPS[name])


class TestServices:
    """WAVE_E2E_SERVICES: 0 waits for no compose port, a list for its own, anything else for all."""

    @pytest.mark.parametrize("group", ["functional", "visual"])
    def test_without_services_a_group_runs_with_no_port_reachable(
        self, shard: Shard, group: str
    ) -> None:
        shard.stop_services()

        done = shard.run(WAVE_E2E_SERVICES="0", WAVE_E2E_GROUPS=group)

        assert done.code == 0, done.lines
        assert shard.phases() == [group]

    @pytest.mark.parametrize("value", [None, "", "1", "sshd http-echo"])
    def test_only_0_skips_the_wait(self, shard: Shard, value: str | None) -> None:
        shard.stop_services()

        skipped = shard.run(WAVE_E2E_SERVICES="0")
        ran = shard.phases()
        waited = shard.run(**({} if value is None else {"WAVE_E2E_SERVICES": value}))

        assert skipped.code == 0, skipped.lines
        assert ran == list(GROUPS)
        assert waited.code == 1, waited.lines
        assert shard.phases() == ran

    def test_a_targeted_shard_without_services_waits_for_none(self, shard: Shard) -> None:
        shard.stop_services()

        done = shard.run(WAVE_E2E_SERVICES="0", TARGET_SPECS="functional/a.spec.ts")

        assert done.code == 0, done.lines
        assert shard.phases() == ["functional"]

    def test_without_services_no_port_is_tried(self, shard: Shard) -> None:
        done = shard.run(WAVE_E2E_SERVICES="0")

        assert done.code == 0, done.lines
        assert reachable(done) == []
        assert list((shard.repo.root / "net" / "10.0.2.2").iterdir()) == []

    @pytest.mark.parametrize(
        "extra",
        [{}, {"WAVE_E2E_SERVICES": ""}, {"WAVE_E2E_SERVICES": "1"}],
        ids=["unset", "empty", "1"],
    )
    def test_with_services_the_integration_phase_waits_for_every_port(
        self, shard: Shard, extra: dict[str, str]
    ) -> None:
        done = shard.run(WAVE_E2E_GROUPS="integration", **extra)

        assert done.code == 0, done.lines
        assert reachable(done) == SERVICES
        assert shard.phases() == ["integration"]

    @pytest.mark.parametrize(
        ("names", "ports"),
        [
            ("sshd", ["ssh-stack (10.0.2.2:9445)"]),
            ("sshd-no-sftp", ["ssh-stack-no-sftp (10.0.2.2:9447)"]),
            ("sshd-no-fwd", ["ssh-stack-no-fwd (10.0.2.2:9448)"]),
            ("http-echo", ["http-echo (10.0.2.2:9449)"]),
            ("tls-lab", ["tls-lab (10.0.2.2:9454)"]),
            ("http-proxy", ["http-proxy (10.0.2.2:9458)"]),
            ("netcat-echo", ["netcat-echo (10.0.2.2:9470)"]),
            ("http-echo sshd", ["http-echo (10.0.2.2:9449)", "ssh-stack (10.0.2.2:9445)"]),
            ("postgres tls-lab", ["tls-lab (10.0.2.2:9454)"]),
        ],
        ids=[
            "sshd",
            "sshd-no-sftp",
            "sshd-no-fwd",
            "http-echo",
            "tls-lab",
            "http-proxy",
            "netcat-echo",
            "two-with-a-port",
            "one-with-a-port",
        ],
    )
    def test_a_list_waits_only_for_the_ports_of_its_services(
        self, shard: Shard, names: str, ports: list[str]
    ) -> None:
        done = shard.run(WAVE_E2E_SERVICES=names, WAVE_E2E_GROUPS="integration")

        assert done.code == 0, done.lines
        assert sorted(waits(done)) == ports
        assert shard.phases() == ["integration"]

    @pytest.mark.parametrize(
        "names", ["postgres", "nested-sshd", "http-proxy-auth", "mssql oracle sshd-banner"]
    )
    def test_services_with_no_port_to_wait_for_run_at_once(self, shard: Shard, names: str) -> None:
        shard.stop_services()

        done = shard.run(WAVE_E2E_SERVICES=names, WAVE_E2E_GROUPS="integration")

        assert done.code == 0, done.lines
        assert waits(done) == []
        assert shard.phases() == ["integration"]

    def test_a_listed_service_that_is_not_reachable_stops_the_shard(self, shard: Shard) -> None:
        shard.stop_services()

        done = shard.run(WAVE_E2E_SERVICES="http-echo", WAVE_E2E_GROUPS="integration")

        assert done.code == 1, done.lines
        tried = [line.split(" ", 2)[2] for line in done.lines if " not reachable at " in line]
        assert tried == [
            "http-echo not reachable at 10.0.2.2:9449 in 60s (is the compose stack up?)"
        ]
        assert shard.phases() == []


# The variable that names a group's specs in targeted mode.
TARGETS = {
    "functional": "TARGET_SPECS",
    "integration": "TARGET_INTEGRATION_SPECS",
    "visual": "TARGET_VISUAL_SPECS",
}


class TestTargeted:
    """In targeted mode each group runs exactly the files of its own variable."""

    def test_integration_specs_run_alone_and_skip_the_type_check(self, shard: Shard) -> None:
        specs = ["integration/http/http-plugin/i1.spec.ts", "integration/ssh/ssh-exec/i2.spec.ts"]

        done = shard.run(TARGET_INTEGRATION_SPECS=" ".join(specs))

        assert done.code == 0, done.lines
        assert shard.phases() == ["integration"]
        assert files(shard.test_runs()[0]) == specs
        assert shard.reports() == ["integration"]
        assert shard.type_checks() == []

    def test_specs_of_every_group_run_in_the_order_of_the_groups(self, shard: Shard) -> None:
        extra = {TARGETS[group]: f"{group}/{next(iter(GROUPS[group]))}" for group in GROUPS}

        done = shard.run(**extra)

        assert done.code == 0, done.lines
        assert shard.phases() == list(GROUPS)
        assert [files(args) for args in shard.test_runs()] == [[one] for one in extra.values()]
        assert shard.type_checks() == []

    @pytest.mark.parametrize("group", GROUPS)
    def test_one_group_alone_leaves_the_others_at_0_in_the_summary(
        self, shard: Shard, group: str
    ) -> None:
        done = shard.run(**{TARGETS[group]: f"{group}/{next(iter(GROUPS[group]))}"})

        assert done.code == 0, done.lines
        assert shard.phases() == [group]
        assert list(shard.summary()) == SUMMARY_KEYS
        assert {shard.summary()[f"{name}_exit"] for name in GROUPS} == {"0"}


class TestSummary:
    """summary.txt holds the seconds and the exit code of every phase."""

    def test_a_full_shard_names_every_phase_in_order(self, shard: Shard) -> None:
        shard.run(index=1, total=2)

        assert list(shard.summary()) == SUMMARY_KEYS
        assert shard.summary()["shard"] == "1/2"
        assert all(value.isdigit() for key, value in shard.summary().items() if key != "shard")

    @pytest.mark.parametrize("group", GROUPS)
    def test_a_phase_that_did_not_run_has_0_and_0(self, shard: Shard, group: str) -> None:
        shard.run(WAVE_E2E_GROUPS=group, STUB_FAIL=group)

        summary = shard.summary()
        others = [name for name in GROUPS if name != group]
        assert list(summary) == SUMMARY_KEYS
        assert {summary[f"{name}_seconds"] for name in others} == {"0"}
        assert {summary[f"{name}_exit"] for name in others} == {"0"}
        assert summary[f"{group}_exit"] == "1"

    @pytest.mark.parametrize("group", GROUPS)
    def test_a_failing_phase_fails_the_shard_and_the_others_still_run(
        self, shard: Shard, group: str
    ) -> None:
        done = shard.run(STUB_FAIL=group)

        assert done.code == 1, done.lines
        assert shard.phases() == list(GROUPS)
        exits = {name: shard.summary().get(f"{name}_exit") for name in GROUPS}
        assert exits == {name: "1" if name == group else "0" for name in GROUPS}


class TestNewBackendPerGroup:
    """Each group runs on a new backend with an empty data folder."""

    def test_a_backend_starts_before_each_group(self, shard: Shard) -> None:
        done = shard.run()

        assert done.code == 0, done.lines
        assert shard.starts() == [
            "backend",
            "functional",
            "backend",
            "integration",
            "backend",
            "visual",
        ]

    def test_no_group_sees_what_another_one_stored(self, shard: Shard) -> None:
        done = shard.run()

        assert done.code == 0, done.lines
        assert {group: shard.left_for(group) for group in GROUPS} == {group: [] for group in GROUPS}

    @pytest.mark.parametrize("group", GROUPS)
    def test_a_run_of_one_group_starts_one_backend(self, shard: Shard, group: str) -> None:
        done = shard.run(WAVE_E2E_GROUPS=group)

        assert done.code == 0, done.lines
        assert shard.starts() == ["backend", group]

    def test_a_group_with_no_planned_file_gets_no_backend(self, shard: Shard) -> None:
        specs = f"functional/{next(iter(FUNCTIONAL))},visual/{OTHER_VISUAL[0]}"

        done = shard.run(WAVE_E2E_SPECS=specs)

        assert done.code == 0, done.lines
        assert shard.starts() == ["backend", "functional", "backend", "visual"]

    def test_the_old_backend_is_gone_before_the_new_one_starts(
        self, shard: Shard, tmp_path: Path
    ) -> None:
        shard.stubs.tool("poetry", LIVE_POETRY)
        shard.stubs.tool("curl", CURL_WHEN_STARTED)

        done = shard.run()

        assert done.code == 0, done.lines
        assert file_lines(tmp_path / "temp" / "beside.txt") == ["0", "0", "0"]

    def test_a_new_backend_that_does_not_come_up_fails_the_shard(self, shard: Shard) -> None:
        shard.stubs.tool("curl", CURL_FIRST_BACKEND_ONLY)
        shard.stubs.tool("date", FAST_DATE)

        done = shard.run()

        assert done.code == 1, done.lines
        assert [line for line in done.lines if "backend did not become ready in 60s" in line]
        assert shard.phases() == ["functional"]

    @pytest.mark.parametrize(
        "extra",
        [
            {
                "TARGET_SPECS": "functional/a.spec.ts",
                "TARGET_INTEGRATION_SPECS": "integration/b.spec.ts",
                "TARGET_VISUAL_SPECS": "visual/c.spec.ts",
            },
            {},
        ],
        ids=["targeted", "no-weights"],
    )
    def test_a_run_with_no_plan_starts_one_for_each_group_too(
        self, shard: Shard, extra: dict[str, str]
    ) -> None:
        if not extra:
            (shard.repo.root / WEIGHTS).unlink()

        done = shard.run(**extra)

        assert done.code == 0, done.lines
        assert shard.starts() == [word for group in GROUPS for word in ("backend", group)]

    def test_each_backend_keeps_an_idle_connection_for_300_seconds(self, shard: Shard) -> None:
        done = shard.run()

        assert done.code == 0, done.lines
        started = [call.args for call in shard.stubs.calls("poetry") if "uvicorn" in call.args]
        assert len(started) == len(GROUPS)
        assert [call.count("--timeout-keep-alive") for call in started] == [1] * len(GROUPS)
        values = [call[call.index("--timeout-keep-alive") + 1] for call in started]
        assert values == ["300"] * len(GROUPS)

    def test_each_group_runs_in_the_e2e_folder(self, shard: Shard) -> None:
        done = shard.run()

        cwd = [line.split(": ", 1)[1] for line in done.lines if " cwd of " in line]
        assert cwd == [str(shard.repo.root / "tests" / "e2e")] * len(GROUPS)

    def test_the_backend_log_keeps_what_each_backend_wrote(self, shard: Shard) -> None:
        shard.stubs.tool("poetry", LOGGING_POETRY)
        shard.stubs.tool("curl", CURL_WHEN_STARTED)

        shard.run()

        written = file_lines(shard.artifacts / "backend.log")
        assert written == ["a backend started"] * len(GROUPS)

    def test_each_backend_gets_a_config_of_its_own(self, shard: Shard) -> None:
        shard.run()

        calls = shard.stubs.calls("scripts/e2e/e2e-config-with-key.sh")
        assert len(calls) == len(GROUPS)

    def test_a_config_that_cannot_be_written_fails_the_shard_and_says_why(
        self, shard: Shard
    ) -> None:
        shard.stubs.script(shard.repo, "scripts/e2e/e2e-config-with-key.sh", CONFIG_ONCE)

        done = shard.run()

        assert done.code == 1, done.lines
        assert "no key for a second config" in done.lines
        assert shard.phases() == ["functional"]

    def test_a_data_folder_that_cannot_be_emptied_fails_the_shard(
        self, shard: Shard, tmp_path: Path
    ) -> None:
        shard.stubs.tool("rm", "sys.exit(1)\n")

        done = shard.run(WAVE_E2E_GROUPS="functional")

        folder = tmp_path / "temp" / "wave-shard-data"
        assert done.code == 1, done.lines
        assert [line for line in done.lines if f"could not empty {folder}" in line]
        assert shard.phases() == []


# Notes the launch environment every Playwright call gets, then acts as the fake Playwright.
LAUNCH_ENV = """
with open(os.path.join(os.environ["TMPDIR"], "launch-env.jsonl"), "a", encoding="utf-8") as seen:
    names = ("CI", "DBUS_SESSION_BUS_ADDRESS", "FC_FONTATIONS")
    seen.write(json.dumps({name: os.environ.get(name) for name in names}) + "\\n")
"""


class TestBrowserLaunchEnvironment:
    """Every Playwright call starts with the bus and font presets the browser launch needs."""

    @pytest.mark.parametrize(
        "extra",
        [{}, {"TARGET_SPECS": "a.spec.ts"}],
        ids=["planned", "targeted"],
    )
    def test_every_playwright_call_gets_both_presets(
        self, shard: Shard, extra: dict[str, str]
    ) -> None:
        configs = {
            CONFIG_OF[group]: (group, PROJECTS_OF[group], {f: p for f, (_w, p) in specs.items()})
            for group, specs in GROUPS.items()
        }
        body = LAUNCH_ENV + FAKE_PLAYWRIGHT.format(configs=configs)
        shard.stubs.file(
            shard.repo.root / "tests/e2e/node_modules/.bin/playwright", "playwright", body
        )

        done = shard.run(DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/1000/bus", **extra)

        assert done.code == 0, done.lines
        seen = [
            json.loads(line) for line in file_lines(shard.tmp_path / "temp" / "launch-env.jsonl")
        ]
        assert seen, "no Playwright call was made"
        assert [entry["CI"] for entry in seen] == ["1"] * len(seen)
        assert [entry["DBUS_SESSION_BUS_ADDRESS"] for entry in seen] == ["disabled:"] * len(seen)
        assert [entry["FC_FONTATIONS"] for entry in seen] == ["1"] * len(seen)


# Notes the folder it serves and what that folder holds when the preview starts.
RECORDING_VITE = """
out = ARGS[ARGS.index("--outDir") + 1]
served = os.path.realpath(os.path.join(os.getcwd(), out))
held = {}
for name in sorted(os.listdir(served)) if os.path.isdir(served) else []:
    with open(os.path.join(served, name), encoding="utf-8") as found:
        held[name] = found.read()
with open(os.path.join(os.environ["TMPDIR"], "served.jsonl"), "a", encoding="utf-8") as seen:
    seen.write(json.dumps({"preview": "preview" in ARGS, "served": served, "held": held}) + "\\n")
"""


class TestFrontendBuildCopy:
    """Each shard serves its own copy of the shared frontend build, made at shard start."""

    @pytest.fixture
    def recording(self, shard: Shard) -> Shard:
        shard.repo.write("frontend/build/index.html", ["shared build"])
        shard.repo.write("frontend/build/chunk-a.js", ["export const a = 1"])
        shard.stubs.file(
            shard.repo.root / "frontend/node_modules/.bin/vite", "vite", RECORDING_VITE
        )
        return shard

    def served(self, shard: Shard) -> list[dict[str, object]]:
        path = shard.tmp_path / "temp" / "served.jsonl"
        return [json.loads(line) for line in file_lines(path)]

    def test_the_preview_serves_a_folder_that_holds_the_build(self, recording: Shard) -> None:
        done = recording.run(WAVE_E2E_GROUPS="functional")

        assert done.code == 0, done.lines
        (seen,) = self.served(recording)
        assert seen["preview"] is True
        assert seen["held"] == {
            "chunk-a.js": "export const a = 1\n",
            "index.html": "shared build\n",
        }

    def test_the_preview_does_not_serve_the_shared_build_folder(self, recording: Shard) -> None:
        shared = (recording.repo.root / "frontend" / "build").resolve()

        done = recording.run(WAVE_E2E_GROUPS="functional")

        assert done.code == 0, done.lines
        (seen,) = self.served(recording)
        served = Path(str(seen["served"]))
        assert served != shared
        assert shared not in served.parents
        assert shared.is_dir()
        assert sorted(p.name for p in shared.iterdir()) == ["chunk-a.js", "index.html"]
