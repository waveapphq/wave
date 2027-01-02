"""Tests for scripts/images/remove-unused-images.sh with a stand-in podman and its image store."""

import subprocess
from pathlib import Path

import pytest

from tests.scripts.image_support import (
    CLEANUP,
    SERVICES,
    copy_clone,
    image_changes,
    image_id,
    image_names,
    image_tree,
    seed,
    store_podman,
    stored,
)
from tests.scripts.script_support import Repo, Run, Stubs, stub_env

MB = 1_000_000
# Images of other projects and names close to the project's; none may ever be touched.
FOREIGN = [
    "docker.io/library/postgres:16",
    "localhost/wave-website:latest",
    "localhost/wave-ci-other:0123456789abcdef",
    "localhost/wave-ci:v1",
    "localhost/wave-ci:0123456789abcdef0",
    "localhost/wave-ci:0123456789ABCDEF",
    "localhost/my-wave-ci:latest",
    "localhost/wave-e2e-unknown:0123456789abcdef",
    "localhost/wave-e2e-unknown:latest",
    "quay.io/wave-ci:0123456789abcdef",
    "wave-ci:0123456789abcdef",
    "<none>:<none>",
]
# The fixed names an older tree gives the images.
FIXED = [
    "localhost/wave-ci:latest",
    "localhost/wave-e2e:latest",
    *[f"localhost/wave-e2e-{service}:latest" for service in SERVICES],
]
EARLIER_ORACLE = "localhost/wave-e2e-oracle:latest"
STRAY_CI = "localhost/wave-ci:0123456789abcdef"
STRAY_POSTGRES = "localhost/wave-e2e-postgres:fedcba9876543210"
# The files of an older tree that name its fixed images.
OLD_TREE = {
    "scripts/images/build-ci-image.sh": ['IMAGE_NAME="wave-ci:latest"'],
    "scripts/images/build-e2e-image.sh": [
        'BASE_IMAGE="wave-ci:latest"',
        'IMAGE_NAME="wave-e2e:latest"',
    ],
    "scripts/e2e/e2e-stack.sh": [
        f'IMAGE_{n}="localhost/wave-e2e-{service}:latest"' for n, service in enumerate(SERVICES)
    ],
    "tests/e2e/services/compose.yaml": ["  sshd:", "    image: localhost/wave-e2e-sshd:latest"],
}


@pytest.fixture(scope="module")
def template(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return image_tree(Repo(tmp_path_factory.mktemp("trees") / "template")).root


@pytest.fixture
def tree(template: Path, tmp_path: Path) -> Path:
    return copy_clone(template, tmp_path / "this")


@pytest.fixture
def newer_clone(template: Path, tmp_path: Path) -> Path:
    """Another clone with other backend packages, so other CI and E2E names."""
    clone = copy_clone(template, tmp_path / "newer")
    with (clone / "backend" / "poetry.lock").open("a", encoding="utf-8") as handle:
        handle.write("# another package\n")
    return clone


@pytest.fixture
def older_clone(tmp_path: Path) -> Path:
    """A clone from before the fingerprints: fixed names in its build files."""
    clone = Repo(tmp_path / "older")
    for rel, lines in OLD_TREE.items():
        clone.write(rel, lines)
    return clone.root


@pytest.fixture
def podman(tmp_path: Path) -> Stubs:
    tools = Stubs(tmp_path / "stubs")
    store_podman(tools)
    return tools


def cleanup(tree: Path, stubs: Stubs, tmp_path: Path, *args: str, **extra: str) -> Run:
    env = stub_env(tmp_path, stubs, **extra)
    done = subprocess.run(
        [str(tree / CLEANUP), *args],
        cwd=tree,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        timeout=60,
        check=False,
    )
    return Run(done.returncode, done.stdout.splitlines())


def sized(names: list[str], size: int = MB) -> dict[str, int]:
    return dict.fromkeys(names, size)


def removed(stubs: Stubs) -> list[str]:
    return [c.args[-1] for c in stubs.calls("podman") if c.args[:1] == ["rmi"]]


class TestWhatItKeeps:
    """With no argument it keeps what this tree asks for and removes the project's other images."""

    def test_this_tree_images_stay_and_the_others_go(
        self, tree: Path, podman: Stubs, tmp_path: Path
    ) -> None:
        own = image_names(tree)
        seed(podman, sized([*own, STRAY_CI, STRAY_POSTGRES]))

        result = cleanup(tree, podman, tmp_path)

        assert result.code == 0, result.lines
        assert len(own) == 17
        assert stored(podman) == set(own)
        assert sorted(removed(podman)) == sorted([STRAY_CI, STRAY_POSTGRES])

    def test_a_foreign_image_is_never_touched(
        self, tree: Path, podman: Stubs, tmp_path: Path
    ) -> None:
        seed(podman, sized([*FOREIGN, STRAY_CI]))

        result = cleanup(tree, podman, tmp_path)

        assert result.code == 0, result.lines
        assert stored(podman) == set(FOREIGN)
        assert removed(podman) == [STRAY_CI]

    def test_an_image_a_container_uses_stays(
        self, tree: Path, podman: Stubs, tmp_path: Path
    ) -> None:
        seed(podman, sized([STRAY_CI, STRAY_POSTGRES, *FIXED[:1]]), used=(STRAY_CI,))

        result = cleanup(tree, podman, tmp_path)

        assert result.code == 0, result.lines
        assert f"Kept {STRAY_CI}: a container uses it" in result.lines
        assert STRAY_CI in stored(podman)
        assert STRAY_CI not in removed(podman)
        assert sorted(removed(podman)) == sorted([STRAY_POSTGRES, FIXED[0]])

    def test_an_image_a_container_uses_by_its_id_stays(
        self, tree: Path, podman: Stubs, tmp_path: Path
    ) -> None:
        seed(podman, sized([STRAY_CI]), used_ids=(image_id(STRAY_CI),))

        result = cleanup(tree, podman, tmp_path)

        assert result.code == 0, result.lines
        assert removed(podman) == []
        assert f"Kept {STRAY_CI}: a container uses it" in result.lines


class TestOtherClones:
    """Each argument is another clone whose images are also kept."""

    def test_a_named_clone_keeps_its_images(
        self, tree: Path, newer_clone: Path, podman: Stubs, tmp_path: Path
    ) -> None:
        theirs = image_names(newer_clone)
        seed(podman, sized([*image_names(tree), *theirs]))

        result = cleanup(tree, podman, tmp_path, str(newer_clone))

        assert result.code == 0, result.lines
        assert removed(podman) == []
        assert set(theirs) <= stored(podman)

    def test_a_clone_not_named_loses_its_images(
        self, tree: Path, newer_clone: Path, podman: Stubs, tmp_path: Path
    ) -> None:
        own, theirs = image_names(tree), image_names(newer_clone)
        only_theirs = sorted(set(theirs) - set(own))
        seed(podman, sized([*own, *theirs]))

        result = cleanup(tree, podman, tmp_path)

        assert result.code == 0, result.lines
        assert len(only_theirs) == 2
        assert sorted(removed(podman)) == only_theirs
        assert stored(podman) == set(own)

    def test_the_fixed_names_go_once_no_named_tree_uses_them(
        self, tree: Path, podman: Stubs, tmp_path: Path
    ) -> None:
        seed(podman, sized([*FIXED, EARLIER_ORACLE]))

        result = cleanup(tree, podman, tmp_path)

        assert result.code == 0, result.lines
        assert sorted(removed(podman)) == sorted([*FIXED, EARLIER_ORACLE])
        assert stored(podman) == set()

    def test_a_named_older_clone_keeps_the_fixed_names_its_files_use(
        self, tree: Path, older_clone: Path, podman: Stubs, tmp_path: Path
    ) -> None:
        seed(podman, sized([*FIXED, EARLIER_ORACLE]))

        result = cleanup(tree, podman, tmp_path, str(older_clone))

        assert result.code == 0, result.lines
        assert removed(podman) == [EARLIER_ORACLE]
        assert stored(podman) == set(FIXED)

    def test_every_named_clone_counts(
        self, tree: Path, newer_clone: Path, older_clone: Path, podman: Stubs, tmp_path: Path
    ) -> None:
        everything = [*image_names(tree), *image_names(newer_clone), *FIXED, STRAY_CI]
        seed(podman, sized(everything))

        result = cleanup(tree, podman, tmp_path, str(newer_clone), str(older_clone))

        assert result.code == 0, result.lines
        assert removed(podman) == [STRAY_CI]


STRAY_E2E = "localhost/wave-e2e:0123456789abcdef"


class TestOrder:
    """An E2E image goes before the CI image it is built from; the rest in a stable order."""

    def test_the_e2e_names_go_before_the_ci_names(
        self, tree: Path, podman: Stubs, tmp_path: Path
    ) -> None:
        seed(podman, sized([STRAY_CI, STRAY_E2E, STRAY_POSTGRES, *FIXED, EARLIER_ORACLE]))

        result = cleanup(tree, podman, tmp_path)

        assert result.code == 0, result.lines
        services = sorted([STRAY_POSTGRES, *FIXED[2:], EARLIER_ORACLE])
        assert removed(podman) == [
            "localhost/wave-e2e:0123456789abcdef",
            "localhost/wave-e2e:latest",
            *services,
            "localhost/wave-ci:0123456789abcdef",
            "localhost/wave-ci:latest",
        ]

    def test_a_dry_run_lists_in_the_same_order(
        self, tree: Path, podman: Stubs, tmp_path: Path
    ) -> None:
        seed(podman, sized([STRAY_CI, STRAY_E2E, STRAY_POSTGRES]))

        result = cleanup(tree, podman, tmp_path, "--dry-run")

        assert result.lines == [
            f"Would remove {STRAY_E2E} (1.0 MB)",
            f"Would remove {STRAY_POSTGRES} (1.0 MB)",
            f"Would remove {STRAY_CI} (1.0 MB)",
            "Would remove 3 images, up to 3.0 MB in all",
        ]


class TestReport:
    """One line per image removed with its size, then a total; a dry run removes nothing."""

    def test_each_removal_and_the_total_are_printed(
        self, tree: Path, podman: Stubs, tmp_path: Path
    ) -> None:
        seed(podman, {STRAY_CI: 1_500_000, STRAY_POSTGRES: 3_355_586_096})

        result = cleanup(tree, podman, tmp_path)

        assert result.lines == [
            f"Removed {STRAY_POSTGRES} (3.4 GB)",
            f"Removed {STRAY_CI} (1.5 MB)",
            "Removed 2 images, up to 3.4 GB in all",
        ]

    def test_a_dry_run_lists_and_removes_nothing(
        self, tree: Path, podman: Stubs, tmp_path: Path
    ) -> None:
        seed(podman, {STRAY_CI: 1_500_000, STRAY_POSTGRES: 2_000_000, FOREIGN[0]: MB})

        result = cleanup(tree, podman, tmp_path, "--dry-run")

        assert result.code == 0, result.lines
        assert result.lines == [
            f"Would remove {STRAY_POSTGRES} (2.0 MB)",
            f"Would remove {STRAY_CI} (1.5 MB)",
            "Would remove 2 images, up to 3.5 MB in all",
        ]
        assert removed(podman) == []
        assert image_changes(podman) == []
        assert stored(podman) == {STRAY_CI, STRAY_POSTGRES, FOREIGN[0]}

    def test_nothing_to_remove_says_so(self, tree: Path, podman: Stubs, tmp_path: Path) -> None:
        seed(podman, sized(image_names(tree)))

        result = cleanup(tree, podman, tmp_path)

        assert result.code == 0, result.lines
        assert result.lines == ["Removed 0 images, up to 0 B in all"]

    def test_a_name_that_shares_its_image_frees_nothing(
        self, tree: Path, podman: Stubs, tmp_path: Path
    ) -> None:
        own = image_names(tree)
        shared = "sha256:" + "cd" * 32
        seed(podman, {own[0]: 2 * MB, FIXED[0]: 2 * MB}, ids={own[0]: shared, FIXED[0]: shared})

        result = cleanup(tree, podman, tmp_path)

        assert result.code == 0, result.lines
        assert result.lines == [
            f"Removed {FIXED[0]} (0 B, its image keeps another name)",
            "Removed 1 image, up to 0 B in all",
        ]


class TestErrors:
    """Usage errors and a clone it cannot read exit 2 before any removal; a failed one exits 1."""

    def test_an_unknown_option_is_a_usage_error(
        self, tree: Path, podman: Stubs, tmp_path: Path
    ) -> None:
        seed(podman, sized([STRAY_CI]))

        result = cleanup(tree, podman, tmp_path, "--no-such-option")

        assert result.code == 2, result.lines
        assert removed(podman) == []

    def test_a_folder_that_is_no_clone_stops_it(
        self, tree: Path, podman: Stubs, tmp_path: Path
    ) -> None:
        seed(podman, sized([STRAY_CI]))
        empty = tmp_path / "empty"
        empty.mkdir()

        result = cleanup(tree, podman, tmp_path, str(empty))

        assert result.code == 2, result.lines
        assert f"Not a WAVE clone: {empty}" in result.lines
        assert removed(podman) == []

    def test_a_clone_whose_names_fail_stops_it(
        self, tree: Path, newer_clone: Path, podman: Stubs, tmp_path: Path
    ) -> None:
        seed(podman, sized([STRAY_CI]))
        (newer_clone / "backend" / "poetry.lock").unlink()

        result = cleanup(tree, podman, tmp_path, str(newer_clone))

        assert result.code == 2, result.lines
        assert removed(podman) == []

    def test_a_failed_removal_exits_1(self, tree: Path, podman: Stubs, tmp_path: Path) -> None:
        seed(podman, sized([STRAY_CI]))

        result = cleanup(tree, podman, tmp_path, STUB_FAIL="podman-rmi")

        assert result.code == 1, result.lines
        assert f"Could not remove {STRAY_CI}" in result.lines
        assert STRAY_CI in stored(podman)
