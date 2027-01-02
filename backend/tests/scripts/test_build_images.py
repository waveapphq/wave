"""Tests for scripts/images/build-ci-image.sh and build-e2e-image.sh with a stand-in podman."""

import subprocess
from pathlib import Path

import pytest

from tests.scripts.image_support import (
    BUILD_CI,
    BUILD_E2E,
    FETCH,
    NO_FETCH,
    builds,
    built_tag,
    ci_image,
    e2e_image,
    image_changes,
    image_tree,
    seed,
    store_podman,
)
from tests.scripts.script_support import CLONE, Repo, Run, Stubs, run, stub_env


@pytest.fixture
def tree(tmp_path: Path) -> Repo:
    return image_tree(Repo(tmp_path / "repo"))


@pytest.fixture
def podman(tmp_path: Path) -> Stubs:
    tools = Stubs(tmp_path / "stubs")
    store_podman(tools)
    return tools


def env_of(tmp_path: Path, stubs: Stubs, **extra: str) -> dict[str, str]:
    runtime = tmp_path / "runtime"
    runtime.mkdir(exist_ok=True)
    return stub_env(tmp_path, stubs, XDG_RUNTIME_DIR=str(runtime), **NO_FETCH, **extra)


def build_script(tree: Repo, stubs: Stubs, tmp_path: Path, rel: str, **extra: str) -> Run:
    return run(tree, [str(tree.root / rel)], env_of(tmp_path, stubs, **extra), timeout=60)


class TestCiImage:
    """build-ci-image.sh builds the CI image of the tree, only when it is missing."""

    def test_a_missing_image_is_built_under_the_tree_name(
        self, tree: Repo, podman: Stubs, tmp_path: Path
    ) -> None:
        result = build_script(tree, podman, tmp_path, BUILD_CI)

        assert result.code == 0, result.lines
        name = ci_image(tree.root)
        assert [c.args for c in builds(podman)] == [
            ["build", "-t", name, "-f", "scripts/images/Containerfile", "."]
        ]
        assert builds(podman)[0].cwd == str(tree.root)
        assert f"✅ CI image ready: {name}" in result.lines

    def test_a_present_image_is_not_built_again(
        self, tree: Repo, podman: Stubs, tmp_path: Path
    ) -> None:
        seed(podman, {ci_image(tree.root): 10})

        result = build_script(tree, podman, tmp_path, BUILD_CI)

        assert result.code == 0, result.lines
        assert builds(podman) == []

    def test_the_wheels_are_fetched_before_the_build(
        self, tree: Repo, podman: Stubs, tmp_path: Path
    ) -> None:
        podman.script(tree, FETCH)

        build_script(tree, podman, tmp_path, BUILD_CI)

        order = [c.tool for c in podman.calls() if c.tool == FETCH or c.args[:1] == ["build"]]
        assert order == [FETCH, "podman"]

    def test_a_failed_build_fails_the_script(
        self, tree: Repo, podman: Stubs, tmp_path: Path
    ) -> None:
        result = build_script(tree, podman, tmp_path, BUILD_CI, STUB_FAIL="podman-build")

        assert result.code != 0, result.lines


def start(tree: Repo, env: dict[str, str]) -> subprocess.Popen[str]:
    return subprocess.Popen(
        [str(tree.root / BUILD_E2E)],
        cwd=tree.root,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )


class TestE2eImage:
    """build-e2e-image.sh builds the CI image of the tree first, then the E2E image on it."""

    def test_both_missing_images_are_built_in_order(
        self, tree: Repo, podman: Stubs, tmp_path: Path
    ) -> None:
        result = build_script(tree, podman, tmp_path, BUILD_E2E)

        assert result.code == 0, result.lines
        ci, e2e = ci_image(tree.root), e2e_image(tree.root)
        assert [built_tag(c) for c in builds(podman)] == [ci, e2e]
        assert builds(podman)[1].args == [
            "build",
            "-t",
            e2e,
            "--build-arg",
            f"CI_IMAGE={ci}",
            "-f",
            "scripts/images/Containerfile.e2e",
            ".",
        ]
        assert f"✅ E2E CI image ready: {e2e}" in result.lines

    def test_two_runs_at_once_build_each_image_once(
        self, tree: Repo, podman: Stubs, tmp_path: Path
    ) -> None:
        env = env_of(tmp_path, podman, STUB_BUILD_SECONDS="0.5")

        callers = [start(tree, env) for _ in range(2)]
        outputs = [caller.communicate(timeout=60)[0] for caller in callers]

        assert [caller.returncode for caller in callers] == [0, 0], outputs
        e2e = e2e_image(tree.root)
        assert [built_tag(c) for c in builds(podman)] == [ci_image(tree.root), e2e]
        for output in outputs:
            assert f"✅ E2E CI image ready: {e2e}" in output.splitlines()

    def test_a_third_run_builds_nothing(self, tree: Repo, podman: Stubs, tmp_path: Path) -> None:
        build_script(tree, podman, tmp_path, BUILD_E2E)
        build_script(tree, podman, tmp_path, BUILD_E2E)

        result = build_script(tree, podman, tmp_path, BUILD_E2E)

        assert result.code == 0, result.lines
        assert len(builds(podman)) == 2
        assert image_changes(podman) == []

    def test_a_failed_ci_build_builds_no_e2e_image(
        self, tree: Repo, podman: Stubs, tmp_path: Path
    ) -> None:
        result = build_script(tree, podman, tmp_path, BUILD_E2E, STUB_FAIL="podman-build")

        assert result.code != 0, result.lines
        assert [built_tag(c) for c in builds(podman)] == [ci_image(tree.root)]


class TestE2eContainerfile:
    """The E2E image starts from the CI image name the build passes, never a fixed one."""

    def test_it_starts_from_the_build_argument(self) -> None:
        lines = (CLONE / "scripts/images/Containerfile.e2e").read_text(encoding="utf-8")
        steps = [line for line in lines.splitlines() if line and not line.startswith("#")]

        assert steps[:2] == ["ARG CI_IMAGE", "FROM ${CI_IMAGE}"]
        assert [line for line in steps if line.startswith("FROM")] == ["FROM ${CI_IMAGE}"]
