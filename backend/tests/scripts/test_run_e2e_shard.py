"""Tests for scripts/e2e/run-e2e-shard.sh over a fake Playwright that knows two projects."""

import json
from dataclasses import dataclass
from pathlib import Path

import pytest

from tests.scripts.script_support import Repo, Run, Stubs, copy_from_clone, run, stub_env

SCRIPT = "scripts/e2e/run-e2e-shard.sh"
PLANNER = "scripts/e2e/e2e-shard-plan.mjs"
WEIGHTS = "tests/e2e/shard-weights.json"
EMPTY_DB = "empty-db-dark"
FIXTURE = "fixture-dark"
FUNCTIONAL = {"a.spec.ts": 30.0}
VISUAL = {"dashboard/e1.spec.ts": (20.0, EMPTY_DB), "lists/n1.spec.ts": (4.0, FIXTURE)}

# Refuses a project the config does not have, as Playwright does; lists or runs nothing else.
FAKE_PLAYWRIGHT = """
for arg in ARGS:
    name = arg.removeprefix("--project=")
    if name != arg and name not in {projects!r}:
        print('Error: Project(s) "' + name + '" not found.')
        sys.exit(1)
if "--list" in ARGS:
    files = {functional!r} if any("functional" in a for a in ARGS) else {visual!r}
    specs = [{{"file": f, "tests": [{{"projectName": p}}]}} for f, p in files.items()]
    print(json.dumps({{"suites": [{{"specs": specs, "suites": []}}]}}))
"""


@dataclass
class Shard:
    """One shard run in a tree that stands for the container's workspace."""

    repo: Repo
    stubs: Stubs
    tmp_path: Path

    def run(self, index: int = 1, total: int = 1, **extra: str) -> Run:
        env = stub_env(
            self.tmp_path,
            self.stubs,
            SHARD_INDEX=str(index),
            SHARD_TOTAL=str(total),
            ARTIFACTS_DIR=str(self.tmp_path / "artifacts"),
            **extra,
        )
        return run(self.repo, ["bash", str(self.repo.root / SCRIPT)], env)

    def test_runs(self) -> list[list[str]]:
        """The arguments of every Playwright run that is no listing."""
        calls = [call.args for call in self.stubs.calls("playwright")]
        return [args for args in calls if "--list" not in args]

    def visual_run(self) -> list[str]:
        """The arguments of the one visual run."""
        (found,) = [a for a in self.test_runs() if not any("functional.config" in x for x in a)]
        return found


def projects(args: list[str]) -> list[str]:
    return sorted(a.removeprefix("--project=") for a in args if a.startswith("--project="))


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
    weights = {"functional": FUNCTIONAL, "visual": {f: w for f, (w, _p) in VISUAL.items()}}
    repo.write(WEIGHTS, [json.dumps(weights)])
    stubs = Stubs(tmp_path / "stubs")
    stubs.node_tools()
    stubs.poetry()
    stubs.tool("curl")
    stubs.script(repo, "scripts/e2e/e2e-config-with-key.sh")
    body = FAKE_PLAYWRIGHT.format(
        projects=[EMPTY_DB, FIXTURE],
        functional={f: "functional-workflow" for f in FUNCTIONAL},
        visual={f: p for f, (_w, p) in VISUAL.items()},
    )
    stubs.file(repo.root / "tests/e2e/node_modules/.bin/playwright", "playwright", body)
    return Shard(repo, stubs, tmp_path)


class TestProjects:
    """Every project a shard passes is one the visual config has."""

    def test_a_planned_shard_with_both_kinds_of_files(self, shard: Shard) -> None:
        done = shard.run()

        assert done.code == 0, done.lines
        assert projects(shard.visual_run()) == [EMPTY_DB, FIXTURE]
        assert "--no-deps" not in shard.visual_run()

    def test_a_planned_shard_that_does_not_own_the_empty_db_project(self, shard: Shard) -> None:
        weights = {"functional": FUNCTIONAL, "visual": {f: 20.0 for f in VISUAL}}
        shard.repo.write(WEIGHTS, [json.dumps(weights)])

        done = [shard.run(index=k, total=3) for k in (1, 2, 3)]

        assert [one.code for one in done] == [0, 0, 0], [one.lines for one in done]
        visual = [a for a in shard.test_runs() if not any("functional.config" in x for x in a)]
        fixture_only = [a for a in visual if "lists/n1.spec.ts" in a]
        assert len(fixture_only) == 1
        assert projects(fixture_only[0]) == [FIXTURE]
        assert "--no-deps" in fixture_only[0]

    def test_a_listed_shard(self, shard: Shard) -> None:
        specs = "functional/a.spec.ts,visual/dashboard/e1.spec.ts,visual/lists/n1.spec.ts"

        done = shard.run(WAVE_E2E_SPECS=specs)

        assert done.code == 0, done.lines
        args = shard.visual_run()
        assert projects(args) == [EMPTY_DB, FIXTURE]
        assert "--no-deps" in args
        assert [a for a in args if a.endswith(".spec.ts")] == list(VISUAL)

    def test_a_targeted_shard(self, shard: Shard) -> None:
        done = shard.run(TARGET_VISUAL_SPECS="lists/n1.spec.ts")

        assert done.code == 0, done.lines
        assert projects(shard.visual_run()) == [EMPTY_DB, FIXTURE]
        assert "lists/n1.spec.ts" in shard.visual_run()

    def test_a_shard_with_no_weights_file(self, shard: Shard) -> None:
        (shard.repo.root / WEIGHTS).unlink()

        done = shard.run(index=2, total=3)

        assert done.code == 0, done.lines
        assert projects(shard.visual_run()) == [EMPTY_DB, FIXTURE]
        assert "--shard=2/3" in shard.visual_run()
