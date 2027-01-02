"""Tests for scripts/e2e/e2e-targeted-local.sh with stub containers and a stub service stack."""

import json
from dataclasses import dataclass
from pathlib import Path

import pytest

from tests.scripts.gate_support import container_runs
from tests.scripts.image_support import (
    NO_FETCH,
    builds,
    built_tag,
    ci_image,
    copy_image_scripts,
    e2e_image,
    image_changes,
    store_podman,
)
from tests.scripts.script_support import (
    Repo,
    Run,
    Stubs,
    copy_from_clone,
    refuse_shared_temp,
    run,
    stub_env,
)

SCRIPT = "scripts/e2e/e2e-targeted-local.sh"
STACK = "scripts/e2e/e2e-stack.sh"
RUN_SHARD_SCRIPT = "scripts/e2e/run-e2e-shard.sh"
SPEC_SERVICES = "scripts/e2e/e2e-spec-services.mjs"
MAP = "tests/e2e/services/spec-services.json"
FUNCTIONAL = [
    "functional/console/console-view/f1.spec.ts",
    "functional/tests/test-list/f2.spec.ts",
]
INTEGRATION = [
    "integration/http/http-plugin/i1.spec.ts",
    "integration/ssh/ssh-exec/i2.spec.ts",
]
VISUAL = ["visual/lists/v1.spec.ts", "visual/dashboard/v2.spec.ts"]
# Specs of folders that need no service.
SIMULATED = [
    "integration/data-blocks/simulated/i3.spec.ts",
    "integration/script-blocks/simulated/i4.spec.ts",
]
# A spec of a folder the map does not hold.
UNLISTED = "integration/workbench/new-topic/i5.spec.ts"
FOLDER_SERVICES = {
    "http/http-plugin": ["http-echo"],
    "ssh/ssh-exec": ["sshd-no-sftp", "sshd"],
    "data-blocks/simulated": [],
    "script-blocks/simulated": [],
}
HTTP_SERVICES = "http-echo"
SSH_SERVICES = "sshd sshd-no-sftp"
BOTH_SERVICES = f"{HTTP_SERVICES} {SSH_SERVICES}"
ENSURING = "✅ Ensuring real-service stack is up"
# Files under tests/e2e that are in no group.
OUTSIDE = [
    "helpers/config.ts",
    "top.spec.ts",
    "functional-notes/n1.spec.ts",
    "services/http/integration/s1.spec.ts",
]


@dataclass
class Targeted:
    """A tree with the script, one file per spec path and stub tools."""

    repo: Repo
    stubs: Stubs
    tmp_path: Path

    def run(self, *specs: str, **extra: str) -> Run:
        refuse_shared_temp(self.repo, SCRIPT)
        env = stub_env(self.tmp_path, self.stubs, **extra)
        return run(self.repo, [str(self.repo.root / SCRIPT), *specs], env)

    def stack(self) -> list[list[str]]:
        """What the script asked of e2e-stack.sh, in order."""
        return [call.args for call in self.stubs.calls(STACK)]

    def shard_env(self) -> dict[str, str]:
        """The variables of the one shard container, or none when it did not start."""
        calls = self.stubs.calls(RUN_SHARD_SCRIPT)
        return calls[0].env if len(calls) == 1 else {}

    def targets(self) -> dict[str, str]:
        """The shard's spec variables, each empty when it is not set."""
        names = ("TARGET_SPECS", "TARGET_INTEGRATION_SPECS", "TARGET_VISUAL_SPECS")
        return {name: self.shard_env().get(name, "") for name in names}

    def order(self) -> list[str]:
        """The stack calls and the shard run, in order."""
        return [
            " ".join(call.args) if call.tool == STACK else "shard"
            for call in self.stubs.calls()
            if call.tool in (STACK, RUN_SHARD_SCRIPT)
        ]


@pytest.fixture
def targeted(tmp_path: Path) -> Targeted:
    repo = Repo(tmp_path / "repo")
    copy_from_clone(repo, SCRIPT)
    copy_from_clone(repo, SPEC_SERVICES)
    copy_image_scripts(repo)
    repo.write(MAP, [json.dumps(FOLDER_SERVICES)])
    for rel in (*FUNCTIONAL, *INTEGRATION, *SIMULATED, UNLISTED, *VISUAL, *OUTSIDE):
        repo.write(f"tests/e2e/{rel}", ["// a file"])
    for folder in ("frontend/src", "frontend/node_modules", "tests/e2e/node_modules"):
        (repo.root / folder).mkdir(parents=True)
    stubs = Stubs(tmp_path / "stubs")
    stubs.podman()
    stubs.node_tools()
    stubs.script(repo, STACK)
    stubs.script(repo, RUN_SHARD_SCRIPT, key="shard")
    return Targeted(repo, stubs, tmp_path)


class TestWithoutIntegrationSpecs:
    """Functional and visual specs need no service, so no stack starts."""

    @pytest.mark.parametrize("extra", [{}, {"WAVE_E2E_KEEP_STACK": "1"}], ids=["plain", "keep"])
    @pytest.mark.parametrize("fail", ["", "shard"], ids=["green", "failing-shard"])
    @pytest.mark.parametrize(
        "specs",
        [FUNCTIONAL, VISUAL, [FUNCTIONAL[0], VISUAL[0]]],
        ids=["functional", "visual", "both"],
    )
    def test_the_stack_is_never_called(
        self, targeted: Targeted, specs: list[str], fail: str, extra: dict[str, str]
    ) -> None:
        result = targeted.run(*specs, STUB_FAIL=fail, **extra)

        assert result.code == (1 if fail else 0), result.lines
        assert targeted.stack() == []
        assert targeted.shard_env().get("WAVE_E2E_SERVICES") == "0"

    @pytest.mark.parametrize("specs", [FUNCTIONAL, VISUAL], ids=["functional", "visual"])
    def test_the_run_passes_when_the_stack_cannot_start(
        self, targeted: Targeted, specs: list[str]
    ) -> None:
        result = targeted.run(*specs, STUB_FAIL=STACK)

        assert result.code == 0, result.lines
        assert len(container_runs(targeted.stubs)) == 1


class TestWithIntegrationSpecs:
    """An integration spec starts the stack before the container and stops it at the end."""

    @pytest.mark.parametrize("fail", ["", "shard"], ids=["green", "failing-shard"])
    @pytest.mark.parametrize(
        ("specs", "services"),
        [
            (INTEGRATION[:1], HTTP_SERVICES),
            (INTEGRATION, BOTH_SERVICES),
            ([FUNCTIONAL[0], INTEGRATION[0]], HTTP_SERVICES),
            ([VISUAL[0], INTEGRATION[1], FUNCTIONAL[1]], SSH_SERVICES),
        ],
        ids=["one", "two", "with-functional", "with-both"],
    )
    def test_the_stack_is_up_before_the_shard_and_down_after_it(
        self, targeted: Targeted, specs: list[str], services: str, fail: str
    ) -> None:
        result = targeted.run(*specs, STUB_FAIL=fail)

        assert result.code == (1 if fail else 0), result.lines
        assert targeted.order() == [f"up --wait {services}", "shard", "down"]
        assert targeted.shard_env().get("WAVE_E2E_SERVICES") == services
        listed = " ".join(spec for spec in specs if spec in INTEGRATION)
        assert targeted.targets()["TARGET_INTEGRATION_SPECS"] == listed

    @pytest.mark.parametrize("fail", ["", "shard"], ids=["green", "failing-shard"])
    def test_a_kept_stack_is_not_stopped(self, targeted: Targeted, fail: str) -> None:
        result = targeted.run(INTEGRATION[0], STUB_FAIL=fail, WAVE_E2E_KEEP_STACK="1")

        assert result.code == (1 if fail else 0), result.lines
        assert targeted.order() == [f"up --wait {HTTP_SERVICES}", "shard"]
        assert targeted.shard_env().get("WAVE_E2E_SERVICES") == HTTP_SERVICES


class TestServices:
    """Only the services the folders of the integration specs need are started."""

    @pytest.mark.parametrize(
        ("specs", "services"),
        [
            (INTEGRATION[:1], HTTP_SERVICES),
            (INTEGRATION[1:], SSH_SERVICES),
            (INTEGRATION, BOTH_SERVICES),
            ([f"./{INTEGRATION[0]}"], HTTP_SERVICES),
            ([SIMULATED[0], INTEGRATION[0]], HTTP_SERVICES),
            ([*FUNCTIONAL, INTEGRATION[0], *VISUAL], HTTP_SERVICES),
        ],
        ids=["one", "sorted", "two-folders", "dot-slash", "with-an-empty-folder", "mixed"],
    )
    def test_listed_folders_start_their_services_alone(
        self, targeted: Targeted, specs: list[str], services: str
    ) -> None:
        result = targeted.run(*specs)

        assert result.code == 0, result.lines
        assert targeted.stack() == [["up", "--wait", *services.split()], ["down"]]
        assert targeted.shard_env().get("WAVE_E2E_SERVICES") == services
        named = [line for line in result.lines if line.startswith(ENSURING)]
        assert named == [f"{ENSURING}: {services}"]

    @pytest.mark.parametrize(
        "specs",
        [[UNLISTED], [INTEGRATION[0], UNLISTED], [FUNCTIONAL[0], UNLISTED, SIMULATED[0]]],
        ids=["alone", "with-a-listed-folder", "mixed"],
    )
    def test_an_unlisted_folder_starts_every_service_and_is_named(
        self, targeted: Targeted, specs: list[str]
    ) -> None:
        result = targeted.run(*specs)

        assert result.code == 0, result.lines
        assert targeted.order() == ["up --wait", "shard", "down"]
        assert targeted.shard_env().get("WAVE_E2E_SERVICES") == "1"
        starts = ("No services listed", ENSURING)
        assert [line for line in result.lines if line.startswith(starts)] == [
            "No services listed for integration/workbench/new-topic: starting every service.",
            f"{ENSURING}...",
        ]

    @pytest.mark.parametrize("extra", [{}, {"WAVE_E2E_KEEP_STACK": "1"}], ids=["plain", "keep"])
    @pytest.mark.parametrize(
        "specs",
        [SIMULATED[:1], SIMULATED, [FUNCTIONAL[0], SIMULATED[0], VISUAL[0]]],
        ids=["one-folder", "two-folders", "mixed"],
    )
    def test_folders_that_need_no_service_start_no_stack(
        self, targeted: Targeted, specs: list[str], extra: dict[str, str]
    ) -> None:
        result = targeted.run(*specs, **extra)

        assert result.code == 0, result.lines
        assert targeted.stack() == []
        assert targeted.shard_env().get("WAVE_E2E_SERVICES") == "0"
        assert [line for line in result.lines if line.startswith(ENSURING)] == []
        listed = " ".join(spec for spec in specs if spec in SIMULATED)
        assert targeted.targets()["TARGET_INTEGRATION_SPECS"] == listed

    def test_a_second_run_on_a_kept_stack_starts_its_own_services(self, targeted: Targeted) -> None:
        done = [
            targeted.run(spec, WAVE_E2E_KEEP_STACK="1") for spec in (INTEGRATION[0], INTEGRATION[1])
        ]

        assert [one.code for one in done] == [0, 0], [one.lines for one in done]
        assert targeted.order() == [
            f"up --wait {HTTP_SERVICES}",
            "shard",
            f"up --wait {SSH_SERVICES}",
            "shard",
        ]

    def test_a_kept_stack_of_every_service_is_not_stopped(self, targeted: Targeted) -> None:
        result = targeted.run(UNLISTED, WAVE_E2E_KEEP_STACK="1")

        assert result.code == 0, result.lines
        assert targeted.order() == ["up --wait", "shard"]


class TestTargets:
    """Each spec lands in the variable of its own group, in the order given."""

    @pytest.mark.parametrize(
        ("specs", "expected"),
        [
            (INTEGRATION, ("", " ".join(INTEGRATION), "")),
            (
                [VISUAL[0], INTEGRATION[0], FUNCTIONAL[0]],
                (FUNCTIONAL[0], INTEGRATION[0], VISUAL[0]),
            ),
            (
                [
                    FUNCTIONAL[1],
                    INTEGRATION[1],
                    FUNCTIONAL[0],
                    VISUAL[1],
                    INTEGRATION[0],
                    VISUAL[0],
                ],
                (
                    f"{FUNCTIONAL[1]} {FUNCTIONAL[0]}",
                    f"{INTEGRATION[1]} {INTEGRATION[0]}",
                    f"{VISUAL[1]} {VISUAL[0]}",
                ),
            ),
        ],
        ids=["integration", "one-of-each", "two-of-each"],
    )
    def test_the_shard_gets_each_group_in_its_own_variable(
        self, targeted: Targeted, specs: list[str], expected: tuple[str, str, str]
    ) -> None:
        result = targeted.run(*specs)

        assert result.code == 0, result.lines
        names = ("TARGET_SPECS", "TARGET_INTEGRATION_SPECS", "TARGET_VISUAL_SPECS")
        assert targeted.targets() == dict(zip(names, expected, strict=True))

    @pytest.mark.parametrize(
        ("specs", "name"),
        [(FUNCTIONAL, "TARGET_SPECS"), (VISUAL, "TARGET_VISUAL_SPECS")],
        ids=["functional", "visual"],
    )
    def test_one_group_alone_leaves_the_other_variables_empty(
        self, targeted: Targeted, specs: list[str], name: str
    ) -> None:
        targeted.run(*specs)

        assert targeted.shard_env().get("WAVE_E2E_SERVICES") == "0"
        assert {k: v for k, v in targeted.targets().items() if v} == {name: " ".join(specs)}


class TestOutsideTheGroups:
    """A path in no group is a usage error before any container."""

    @pytest.mark.parametrize("rel", OUTSIDE)
    @pytest.mark.parametrize(
        "before",
        [[], [FUNCTIONAL[0], INTEGRATION[0], VISUAL[0]]],
        ids=["only", "after-a-spec-of-each-group"],
    )
    def test_it_is_named_and_stops_the_run(
        self, targeted: Targeted, before: list[str], rel: str
    ) -> None:
        result = targeted.run(*before, rel)

        assert result.code == 2, result.lines
        assert f"❌ Not in a Playwright group: tests/e2e/{rel}" in result.lines
        assert container_runs(targeted.stubs) == []
        assert targeted.stack() == []


class TestDotSlash:
    """A leading ./ is dropped, so the path keeps its group."""

    @pytest.mark.parametrize(
        ("spec", "name"),
        [
            (FUNCTIONAL[0], "TARGET_SPECS"),
            (INTEGRATION[0], "TARGET_INTEGRATION_SPECS"),
            (VISUAL[0], "TARGET_VISUAL_SPECS"),
        ],
        ids=["functional", "integration", "visual"],
    )
    def test_the_spec_runs_in_its_group(self, targeted: Targeted, spec: str, name: str) -> None:
        result = targeted.run(f"./{spec}")

        assert result.code == 0, result.lines
        assert targeted.targets()[name] == spec


class TestClosingLine:
    """The last lines point at the results folder of each group."""

    def test_it_names_no_single_group(self, targeted: Targeted) -> None:
        result = targeted.run(INTEGRATION[0])

        named = [line for line in result.lines if line.startswith("Artifacts: ")]
        folder = targeted.repo.root / "ci-output" / "e2e-targeted-artifacts"
        assert named == [f"Artifacts: {folder} (backend.log, <group>-results/, traces)"]


NO_IMAGE = "❌ The E2E CI image of this tree could not be built"


class TestImage:
    """The run uses the E2E image of the tree, built first when it is missing."""

    def test_the_shard_runs_the_tree_image(self, targeted: Targeted) -> None:
        result = targeted.run(FUNCTIONAL[0])

        assert result.code == 0, result.lines
        (call,) = container_runs(targeted.stubs)
        assert e2e_image(targeted.repo.root) in call.args

    def test_missing_images_are_built_once_then_used(self, targeted: Targeted) -> None:
        store_podman(targeted.stubs)

        result = targeted.run(FUNCTIONAL[0], **NO_FETCH)

        assert result.code == 0, result.lines
        root = targeted.repo.root
        assert [built_tag(c) for c in builds(targeted.stubs)] == [ci_image(root), e2e_image(root)]
        (call,) = container_runs(targeted.stubs)
        assert e2e_image(root) in call.args
        assert image_changes(targeted.stubs) == []

    @pytest.mark.parametrize(
        "specs", [FUNCTIONAL[:1], INTEGRATION[:1]], ids=["functional", "integration"]
    )
    def test_a_failed_build_stops_the_run(self, targeted: Targeted, specs: list[str]) -> None:
        store_podman(targeted.stubs)

        result = targeted.run(*specs, STUB_FAIL="podman-build", **NO_FETCH)

        assert result.code == 1, result.lines
        assert NO_IMAGE in result.lines
        assert container_runs(targeted.stubs) == []
        assert targeted.stack() == []
