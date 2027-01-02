"""Tests for scripts/e2e/e2e-spec-services.mjs and the map of the clone it reads."""

import json
import re
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path

import pytest
import yaml

from tests.scripts.script_support import CLONE, Repo, copy_from_clone, read_json

SCRIPT = "scripts/e2e/e2e-spec-services.mjs"
MAP = "tests/e2e/services/spec-services.json"
FOLDERS = {
    "http/http-plugin": ["http-echo"],
    "ssh/sftp": ["sshd-no-sftp", "sshd"],
    "ssh/ssh-tunnel": ["sshd", "postgres", "http-target"],
    "data-blocks/simulated": [],
    "script-blocks/simulated": [],
}
HTTP = "integration/http/http-plugin/v-a.spec.ts"
HTTP_TOO = "integration/http/http-plugin/v-b.spec.ts"
SFTP = "integration/ssh/sftp/v-c.spec.ts"
TUNNEL = "integration/ssh/ssh-tunnel/v-d.spec.ts"
EMPTY = "integration/data-blocks/simulated/v-e.spec.ts"
EMPTY_TOO = "integration/script-blocks/simulated/v-f.spec.ts"
NEW = "integration/workbench/new-topic/v-g.spec.ts"
NEW_TOO = "integration/workbench/new-topic/v-h.spec.ts"
OTHER_NEW = "integration/runs/other-topic/v-i.spec.ts"
# Both lie in a folder whose name the map holds, under another group.
FUNCTIONAL = "functional/ssh/sftp/v-j.spec.ts"
VISUAL = "visual/ssh/ssh-tunnel/v-k.spec.ts"
# In no folder of the map.
OTHER_GROUPS = ["functional/console/console-view/v-l.spec.ts", "visual/dashboard/v-m.spec.ts"]


def unlisted(folder: str) -> str:
    return f"No services listed for integration/{folder}: starting every service."


@dataclass
class Chooser:
    """A tree with the script and a map."""

    repo: Repo
    map_path: Path

    def run(self, *specs: str) -> subprocess.CompletedProcess[str]:
        node = shutil.which("node")
        assert node is not None, "node is not on PATH"
        return subprocess.run(
            [node, SCRIPT, "--map", str(self.map_path), *specs],
            cwd=self.repo.root,
            env={"PATH": f"{Path(node).parent}:/usr/bin:/bin", "HOME": str(self.repo.root)},
            capture_output=True,
            text=True,
            timeout=40,
            check=False,
        )


@pytest.fixture
def chooser(tmp_path: Path) -> Chooser:
    repo = Repo(tmp_path / "repo")
    copy_from_clone(repo, SCRIPT)
    repo.write(MAP, [json.dumps(FOLDERS)])
    return Chooser(repo, repo.root / MAP)


class TestListedFolders:
    """The services of every given spec's folder, sorted and each once, on one line."""

    @pytest.mark.parametrize(
        ("specs", "line"),
        [
            ([HTTP], "http-echo"),
            ([HTTP, HTTP_TOO], "http-echo"),
            ([SFTP], "sshd sshd-no-sftp"),
            ([TUNNEL], "http-target postgres sshd"),
            ([SFTP, TUNNEL], "http-target postgres sshd sshd-no-sftp"),
            ([TUNNEL, HTTP, SFTP], "http-echo http-target postgres sshd sshd-no-sftp"),
            ([EMPTY, HTTP], "http-echo"),
        ],
        ids=[
            "one",
            "two-of-one-folder",
            "sorted",
            "three-services",
            "two-folders",
            "three-folders",
            "with-an-empty-folder",
        ],
    )
    def test_it_prints_the_sorted_union(
        self, chooser: Chooser, specs: list[str], line: str
    ) -> None:
        done = chooser.run(*specs)

        assert done.stdout == f"{line}\n", done.stderr
        assert done.stderr == ""
        assert done.returncode == 0

    @pytest.mark.parametrize("specs", [[EMPTY], [EMPTY, EMPTY_TOO]], ids=["one", "two"])
    def test_folders_that_need_no_service_give_none(
        self, chooser: Chooser, specs: list[str]
    ) -> None:
        done = chooser.run(*specs)

        assert done.stdout == "none\n", done.stderr
        assert done.stderr == ""
        assert done.returncode == 0


class TestUnlistedFolder:
    """A folder that is not in the map asks for every service and is named on stderr."""

    @pytest.mark.parametrize(
        ("specs", "folders"),
        [
            ([NEW], ["workbench/new-topic"]),
            ([NEW, NEW_TOO], ["workbench/new-topic"]),
            ([HTTP, NEW], ["workbench/new-topic"]),
            ([NEW, EMPTY], ["workbench/new-topic"]),
            ([NEW, SFTP, OTHER_NEW], ["runs/other-topic", "workbench/new-topic"]),
        ],
        ids=["one", "two-of-one-folder", "with-a-listed", "with-an-empty", "two-folders"],
    )
    def test_it_prints_all_and_one_line_per_folder(
        self, chooser: Chooser, specs: list[str], folders: list[str]
    ) -> None:
        done = chooser.run(*specs)

        assert done.stdout == "all\n", done.stderr
        assert sorted(done.stderr.splitlines()) == [unlisted(folder) for folder in folders]
        assert done.returncode == 0


class TestOtherGroups:
    """A functional or a visual spec is not read, whatever its folder."""

    @pytest.mark.parametrize(
        ("specs", "line"),
        [
            ([FUNCTIONAL, HTTP, VISUAL], "http-echo"),
            ([*OTHER_GROUPS, HTTP], "http-echo"),
            ([FUNCTIONAL, EMPTY], "none"),
        ],
        ids=["in-a-folder-of-the-map", "in-no-folder-of-the-map", "with-an-empty-folder"],
    )
    def test_it_adds_no_service(self, chooser: Chooser, specs: list[str], line: str) -> None:
        done = chooser.run(*specs)

        assert done.stdout == f"{line}\n", done.stderr
        assert done.stderr == ""
        assert done.returncode == 0


class TestUnreadableMap:
    """A map that is missing or no JSON stops the script with the map's path."""

    @pytest.mark.parametrize(
        "text",
        [None, "", '{"http/http-plugin": ["http-echo"],}'],
        ids=["missing", "empty", "no-json"],
    )
    def test_it_names_the_map_and_exits_1(self, chooser: Chooser, text: str | None) -> None:
        if text is None:
            chooser.map_path.unlink()
        else:
            chooser.map_path.write_text(text, encoding="utf-8")

        done = chooser.run(HTTP)

        line = f"e2e-spec-services: cannot read {chooser.map_path}"
        assert done.stderr.splitlines() == [line]
        assert done.stdout == ""
        assert done.returncode == 1


E2E = CLONE / "tests" / "e2e"
PORT_CONSTANT = re.compile(
    r"^export const (\w+_PORT) = (?:process\.env\.\w+ \|\| )?'(\d+)'$", re.MULTILINE
)


def spec_folders() -> list[str]:
    """Every <area>/<topic> folder of the integration group that holds a spec."""
    root = E2E / "integration"
    return sorted({p.parent.relative_to(root).as_posix() for p in root.rglob("*.spec.ts")})


def published() -> dict[str, set[str]]:
    """Each published port of the stack with the services that publish it."""
    found: dict[str, set[str]] = {}
    stack = yaml.safe_load((E2E / "services" / "compose.yaml").read_text(encoding="utf-8"))
    for name, service in stack["services"].items():
        for port in service.get("ports", []):
            found.setdefault(port.split(":")[1], set()).add(name)
    return found


def compose_services() -> set[str]:
    stack = yaml.safe_load((E2E / "services" / "compose.yaml").read_text(encoding="utf-8"))
    return set(stack["services"])


def service_of_constant() -> dict[str, str]:
    """Each port constant of helpers/config.ts whose port exactly one service publishes."""
    ports = published()
    text = (E2E / "helpers" / "config.ts").read_text(encoding="utf-8")
    pairs = [(name, ports.get(port, set())) for name, port in PORT_CONSTANT.findall(text)]
    return {name: next(iter(names)) for name, names in pairs if len(names) == 1}


def used_services(folder: str) -> set[str]:
    """The services whose port constant a folder's own files name."""
    files = sorted((E2E / "integration" / folder).glob("*.ts"))
    words = {w for p in files for w in re.findall(r"\w+_PORT\b", p.read_text(encoding="utf-8"))}
    return {service for name, service in service_of_constant().items() if name in words}


class TestTheMap:
    """The map of the clone names every integration folder and what its specs use."""

    def test_the_tree_reads_as_these_tests_assume(self) -> None:
        constants = service_of_constant()

        assert constants["SSH_MAIN_PORT"] == "sshd"
        assert constants["HTTP_MAIN_PORT"] == "http-echo"
        assert constants["POSTGRES_PORT"] == "postgres"
        assert constants["OCI_REGISTRY_PORT"] == "oci-registry"
        assert "BACKEND_PORT" not in constants
        assert "POSTGRES_INTERNAL_PORT" not in constants
        assert "http-echo" in used_services("http/http-plugin")
        assert all(len(folder.split("/")) == 2 for folder in spec_folders())

    def test_its_keys_are_the_folders_that_hold_a_spec(self) -> None:
        assert (CLONE / MAP).is_file(), f"{MAP} does not exist in the clone."

        assert sorted(read_json(CLONE / MAP)) == spec_folders()

    def test_it_names_only_services_of_the_stack(self) -> None:
        assert (CLONE / MAP).is_file(), f"{MAP} does not exist in the clone."

        folders = read_json(CLONE / MAP)
        assert all(isinstance(names, list) for names in folders.values())
        named = {name for names in folders.values() for name in names}
        assert named - compose_services() == set()

    def test_a_folder_with_the_kubernetes_gateway_has_its_cluster(self) -> None:
        assert (CLONE / MAP).is_file(), f"{MAP} does not exist in the clone."

        folders = read_json(CLONE / MAP)
        with_gateway = {folder for folder, names in folders.items() if "k8s-gateway" in names}
        assert with_gateway
        assert [folder for folder in sorted(with_gateway) if "kwok" not in folders[folder]] == []

    def test_a_folder_lists_each_service_whose_port_its_files_name(self) -> None:
        assert (CLONE / MAP).is_file(), f"{MAP} does not exist in the clone."

        folders = read_json(CLONE / MAP)
        missing = {
            folder: sorted(used_services(folder) - set(folders.get(folder, [])))
            for folder in spec_folders()
        }
        assert {folder: names for folder, names in missing.items() if names} == {}
