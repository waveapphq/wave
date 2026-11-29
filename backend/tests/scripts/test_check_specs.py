"""Tests for tests/e2e/check-specs.mjs over a fake Playwright listing."""

import json
import shutil
from dataclasses import dataclass
from pathlib import Path

import pytest

from tests.scripts.script_support import Repo, Run, Stubs, copy_from_clone, run, stub_env

SCRIPT = "tests/e2e/check-specs.mjs"
VISUAL_CONFIG = "playwright.config.ts"
FUNCTIONAL_CONFIG = "playwright.functional.config.ts"
VISUAL = ["dashboard/v-dash-01.spec.ts", "lists/v-list-01.spec.ts"]
FUNCTIONAL = ["helm/v-helm.spec.ts", "lists/v-lists.spec.ts"]
PASS_LINE = "4 spec files, each in a Playwright run."

# Lists the files of lists.json for the config a call names; a config in `broken` fails.
FAKE_PLAYWRIGHT = """
with open({lists!r}, encoding="utf-8") as found:
    lists = json.load(found)
names = " ".join(ARGS)
config = {functional!r} if {functional!r} in names else {visual!r}
if config in lists["broken"]:
    print("Error: no such project in " + config)
    print("at load (" + config + ":9)", file=sys.stderr)
    sys.exit(1)
root = os.path.join({e2e!r}, "functional" if config == {functional!r} else "visual")
suites = [
    {{
        "title": file,
        "file": file,
        "specs": [],
        "suites": [
            {{"title": "S1", "file": file, "specs": [{{"file": file, "tests": [{{}}]}}]}}
        ],
    }}
    for file in lists[config]
]
print(json.dumps({{"config": {{"rootDir": root}}, "suites": suites, "errors": []}}))
"""


@dataclass
class Tree:
    """A tests/e2e folder whose spec files and listings a test sets."""

    repo: Repo
    stubs: Stubs
    tmp_path: Path

    @property
    def e2e(self) -> Path:
        return self.repo.root / "tests" / "e2e"

    def lists(
        self,
        visual: list[str] = VISUAL,
        functional: list[str] = FUNCTIONAL,
        broken: tuple[str, ...] = (),
    ) -> None:
        """Set the files each config lists and the configs whose listing fails."""
        found = {VISUAL_CONFIG: visual, FUNCTIONAL_CONFIG: functional, "broken": list(broken)}
        (self.tmp_path / "lists.json").write_text(json.dumps(found), encoding="utf-8")

    def check(self) -> Run:
        node = shutil.which("node")
        assert node is not None, "node is not on PATH"
        env = stub_env(self.tmp_path, self.stubs)
        return run(self.repo, [node, str(self.repo.root / SCRIPT)], env, cwd=self.e2e)


@pytest.fixture
def tree(tmp_path: Path) -> Tree:
    repo = Repo(tmp_path / "repo")
    copy_from_clone(repo, SCRIPT)
    for config in (VISUAL_CONFIG, FUNCTIONAL_CONFIG):
        repo.write(f"tests/e2e/{config}", ["export default {}"])
    repo.write("tests/e2e/package.json", ['{"name": "e2e"}'])
    for rel in VISUAL:
        repo.write(f"tests/e2e/visual/{rel}", ["// a spec"])
    for rel in FUNCTIONAL:
        repo.write(f"tests/e2e/functional/{rel}", ["// a spec"])
    stubs = Stubs(tmp_path / "stubs")
    body = FAKE_PLAYWRIGHT.format(
        lists=str(tmp_path / "lists.json"),
        functional=FUNCTIONAL_CONFIG,
        visual=VISUAL_CONFIG,
        e2e=str(repo.root / "tests" / "e2e"),
    )
    stubs.file(repo.root / "tests/e2e/node_modules/.bin/playwright", "playwright", body)
    stubs.tool("npx", body)
    made = Tree(repo, stubs, tmp_path)
    made.lists()
    return made


class TestEverySpecIsListed:
    """Exit 0 with one count line."""

    def test_the_count_line_is_printed(self, tree: Tree) -> None:
        done = tree.check()

        assert done.lines == [PASS_LINE]
        assert done.code == 0

    def test_a_file_that_is_no_spec_is_not_counted(self, tree: Tree) -> None:
        tree.repo.write("tests/e2e/visual/lists/helpers.ts", ["// a helper"])
        tree.repo.write("tests/e2e/helpers/canvas.spec.ts", ["// outside both folders"])

        done = tree.check()

        assert done.lines == [PASS_LINE]
        assert done.code == 0

    def test_both_configs_are_listed_with_every_project(self, tree: Tree) -> None:
        tree.check()

        listed = [call.args for call in tree.stubs.calls()]

        assert len(listed) == 2
        for args in listed:
            assert "test" in args
            assert "--list" in args
            assert "--reporter=json" in args
            assert not any(arg.startswith("--project") for arg in args)
        configs = sorted(arg for args in listed for arg in args if arg.startswith("--config="))
        assert configs == [f"--config={c}" for c in (VISUAL_CONFIG, FUNCTIONAL_CONFIG)]


class TestALostSpec:
    """Exit 1 with one line per spec file no config lists."""

    @pytest.mark.parametrize("folder", ["visual", "functional"])
    def test_it_is_named(self, tree: Tree, folder: str) -> None:
        tree.repo.write(f"tests/e2e/{folder}/new/lost.spec.ts", ["// a spec"])

        done = tree.check()

        assert done.lines == [f"Spec file in no Playwright run: {folder}/new/lost.spec.ts"]
        assert done.code == 1

    def test_each_lost_file_has_its_own_line(self, tree: Tree) -> None:
        tree.repo.write("tests/e2e/visual/canvas/one.spec.ts", ["// a spec"])
        tree.repo.write("tests/e2e/functional/deep/er/two.spec.ts", ["// a spec"])

        done = tree.check()

        assert sorted(done.lines) == [
            "Spec file in no Playwright run: functional/deep/er/two.spec.ts",
            "Spec file in no Playwright run: visual/canvas/one.spec.ts",
        ]
        assert done.code == 1

    def test_the_same_path_in_the_other_folder_does_not_hide_it(self, tree: Tree) -> None:
        tree.repo.write(f"tests/e2e/functional/{VISUAL[0]}", ["// a spec"])

        done = tree.check()

        assert done.lines == [f"Spec file in no Playwright run: functional/{VISUAL[0]}"]
        assert done.code == 1


class TestAListingThatFails:
    """Exit 2 with Playwright's own output."""

    @pytest.mark.parametrize("config", [VISUAL_CONFIG, FUNCTIONAL_CONFIG])
    def test_playwrights_output_is_shown(self, tree: Tree, config: str) -> None:
        tree.lists(broken=(config,))

        done = tree.check()

        assert f"Error: no such project in {config}" in done.lines
        assert f"at load ({config}:9)" in done.lines
        assert PASS_LINE not in done.lines
        assert done.code == 2
