"""Tests for scripts/images/image-names.sh: names from build inputs, one build under a lock."""

import re
import subprocess
import time
from collections.abc import Callable
from pathlib import Path

import pytest

from tests.scripts.image_support import (
    NAME_PATTERN,
    NAMES,
    REPOSITORIES,
    builds,
    built_tag,
    copy_clone,
    image_changes,
    image_tree,
    lock_dir,
    names_by_repository,
    names_run,
    seed,
    store,
    store_podman,
)
from tests.scripts.script_support import CLONE, Repo, Stubs, stub_env

CI = {"wave-ci", "wave-e2e"}
E2E = {"wave-e2e"}
SERVICES = "tests/e2e/services"
CA = "tests/e2e/simulators/https/certs/ca.pem"
DATABASE_CERT = f"{SERVICES}/tls-lab/certs/database.crt"
# The services whose Containerfile copies the lab CA, alone or with its folder.
CA_USERS = {
    "http-target",
    "tls-lab",
    "postgres",
    "mariadb",
    "oracle-tls",
    "opensearch",
    "opensearch-gateway",
    "oci-registry",
}


def append(rel: str, text: str = "# changed") -> Callable[[Path], None]:
    def change(root: Path) -> None:
        with (root / rel).open("a", encoding="utf-8") as handle:
            handle.write(text + "\n")

    return change


def add(rel: str) -> Callable[[Path], None]:
    def change(root: Path) -> None:
        (root / rel).parent.mkdir(parents=True, exist_ok=True)
        (root / rel).write_text("new\n", encoding="utf-8")

    return change


def not_executable(rel: str) -> Callable[[Path], None]:
    def change(root: Path) -> None:
        (root / rel).chmod(0o644)

    return change


PYPROJECT = "backend/pyproject.toml"


def edit(rel: str, old: str, new: str) -> Callable[[Path], None]:
    """Replace a text that occurs once in the file."""

    def change(root: Path) -> None:
        text = (root / rel).read_text(encoding="utf-8")
        assert text.count(old) == 1, old
        (root / rel).write_text(text.replace(old, new), encoding="utf-8")

    return change


def under(header: str, line: str) -> Callable[[Path], None]:
    """Add a line right below a table header of pyproject.toml."""
    return edit(PYPROJECT, f"{header}\n", f"{header}\n{line}\n")


def black_table_last(root: Path) -> None:
    """Move the [tool.black] table, unchanged, to the end of pyproject.toml."""
    text = (root / PYPROJECT).read_text(encoding="utf-8")
    start = text.index("[tool.black]\n")
    end = text.index("\n[", start) + 1
    block = text[start:end]
    assert block.count("\n") >= 3, block
    (root / PYPROJECT).write_text(text[:start] + text[end:] + "\n" + block, encoding="utf-8")


def first_initdb(root: Path) -> None:
    folder = root / SERVICES / "postgres" / "initdb"
    first = sorted(p for p in folder.iterdir() if p.is_file())[0]
    append(first.relative_to(root).as_posix(), "-- changed")(root)


def services(*names: str) -> set[str]:
    return {f"wave-e2e-{name}" for name in names}


# A change in a second tree -> the images whose name it changes.
CHANGES: dict[str, tuple[Callable[[Path], None], set[str]]] = {
    "identical-copy": (lambda root: None, set()),
    "poetry-lock": (append("backend/poetry.lock"), CI),
    "pyproject-tool-setting": (
        edit(
            PYPROJECT,
            "line-length = 100\ntarget-version = ['py312']",
            "line-length = 99\ntarget-version = ['py312']",
        ),
        set(),
    ),
    "pyproject-pytest-setting": (edit(PYPROJECT, "timeout = 60", "timeout = 90"), set()),
    "pyproject-comment-outside-the-tables": (under("[tool.ruff]", "# a note"), set()),
    "pyproject-other-table-order": (black_table_last, set()),
    "pyproject-new-tool-table": (append(PYPROJECT, "[tool.other]\nsetting = 1"), set()),
    "pyproject-dependency": (under("[tool.poetry.dependencies]", 'extra-package = "^1.0"'), CI),
    "pyproject-dev-dependency": (
        under("[tool.poetry.group.dev.dependencies]", 'extra-tool = "1.0"'),
        CI,
    ),
    "pyproject-poetry-table": (
        edit(
            PYPROJECT,
            'packages = [{include = "wavecore"}]',
            'packages = [{include = "wavecore"}, {include = "other"}]',
        ),
        CI,
    ),
    "pyproject-poetry-scripts": (
        under("[tool.poetry.scripts]", 'other = "wavecore.other:main"'),
        CI,
    ),
    "pyproject-build-system": (
        edit(
            PYPROJECT,
            'requires = ["poetry-core>=2.0.0,<3.0.0"]',
            'requires = ["poetry-core>=2.1.0,<3.0.0"]',
        ),
        CI,
    ),
    "pyproject-project-table": (append(PYPROJECT, '[project]\nname = "wavecore"'), CI),
    "pyproject-project-subtable": (
        append(PYPROJECT, '[project.scripts]\nother = "wavecore.other:main"'),
        CI,
    ),
    "pyproject-dependency-groups": (append(PYPROJECT, '[dependency-groups]\nlint = ["ruff"]'), CI),
    "ci-containerfile": (append("scripts/images/Containerfile"), CI),
    "wheels-lock": (append("backend/vendor/wheels.lock", " "), CI),
    "wheel-fetch-script": (append("scripts/lib/fetch-remote-wheels.sh"), CI),
    "e2e-containerfile": (append("scripts/images/Containerfile.e2e"), E2E),
    "backend-source": (append("backend/wavecore/module.py", "y = 2"), set()),
    "spec": (append("tests/e2e/functional/a.spec.ts", "// changed"), set()),
    "postgres-initdb": (first_initdb, services("postgres")),
    "postgres-containerfile": (append(f"{SERVICES}/postgres/Containerfile"), services("postgres")),
    "shared-database-cert": (append(DATABASE_CERT), services("postgres", "mariadb", "mssql")),
    "lab-ca": (append(CA), {f"wave-e2e-{name}" for name in CA_USERS}),
    "sshd-config": (append(f"{SERVICES}/sshd/sshd_config"), services("sshd")),
    "new-file-in-a-copied-folder": (add(f"{SERVICES}/kwok/manifests/new.yaml"), services("kwok")),
    "lost-executable-bit": (
        not_executable(f"{SERVICES}/postgres/healthcheck.sh"),
        services("postgres"),
    ),
    "node-modules-in-a-context": (add(f"{SERVICES}/kwok/node_modules/x/index.js"), set()),
    "python-cache-in-a-copied-folder": (
        add("tests/e2e/simulators/https/__pycache__/x.pyc"),
        set(),
    ),
    "file-no-build-copies": (add(f"{SERVICES}/notes.md"), set()),
}


@pytest.fixture(scope="module")
def first(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return image_tree(Repo(tmp_path_factory.mktemp("trees") / "a")).root


@pytest.fixture(scope="module")
def first_names(first: Path) -> dict[str, str]:
    return names_by_repository(first)


def second(first: Path, tmp_path: Path) -> Path:
    return copy_clone(first, tmp_path / "b")


class TestNames:
    """The same files give the same names anywhere; a changed input renames its images only."""

    def test_run_alone_it_prints_one_name_per_image_in_order(self, first: Path) -> None:
        done = names_run(first)

        assert done.returncode == 0, done.stderr
        lines = done.stdout.splitlines()
        assert [re.fullmatch(NAME_PATTERN, line) is not None for line in lines] == [True] * 17
        assert [line.split("/", 1)[1].rsplit(":", 1)[0] for line in lines] == REPOSITORIES

    def test_a_second_run_prints_the_same_names(
        self, first: Path, first_names: dict[str, str]
    ) -> None:
        assert names_by_repository(first) == first_names

    @pytest.mark.parametrize("case", CHANGES)
    def test_a_change_renames_exactly_the_images_that_read_it(
        self, first: Path, first_names: dict[str, str], tmp_path: Path, case: str
    ) -> None:
        change, renamed = CHANGES[case]
        tree = second(first, tmp_path)
        change(tree)

        names = names_by_repository(tree)

        assert sorted(names) == sorted(first_names), names
        assert {repo for repo in names if names[repo] != first_names[repo]} == renamed

    def test_an_argument_is_a_usage_error(self, first: Path) -> None:
        done = names_run(first, "extra")

        assert done.returncode == 2, done.stdout
        assert done.stdout == ""

    def test_a_python3_without_tomllib_gives_way_to_a_newer_python(
        self, first: Path, first_names: dict[str, str], tmp_path: Path
    ) -> None:
        old = tmp_path / "old-python"
        old.mkdir()
        (old / "python3").write_text("#!/bin/sh\nexit 1\n", encoding="utf-8")
        (old / "python3").chmod(0o755)

        done = subprocess.run(
            [str(first / NAMES)],
            cwd=first,
            capture_output=True,
            text=True,
            env={"PATH": f"{old}:/usr/bin:/bin", "LANG": "C.UTF-8"},
            timeout=60,
            check=False,
        )

        assert done.returncode == 0, done.stderr
        assert done.stdout.split() == list(first_names.values())


class TestMissingInput:
    """A missing build input gives no name at all."""

    @pytest.mark.parametrize(
        "rel",
        ["backend/poetry.lock", PYPROJECT, f"{SERVICES}/sshd/sshd_config"],
        ids=["lock", "pyproject", "copied"],
    )
    def test_it_fails_and_names_the_file(self, first: Path, tmp_path: Path, rel: str) -> None:
        tree = second(first, tmp_path)
        (tree / rel).unlink()

        done = names_run(tree)

        assert done.returncode != 0
        assert f"A build input is missing: {tree}/{rel}" in done.stderr.splitlines()
        assert not [line for line in done.stdout.splitlines() if line.startswith("localhost/")]


class TestUnreadablePyproject:
    """A pyproject.toml whose dependency tables cannot be read gives no name at all."""

    @pytest.mark.parametrize(
        "text",
        [
            "[tool.poetry\nname = 'x'\n",
            "[tool.poetry]\nname = 'x'\nname = 'y'\n",
            "[tool.black]\nline-length = 100\n",
            "tool = 1\n",
        ],
        ids=["broken-header", "duplicate-key", "no-dependency-table", "tool-not-a-table"],
    )
    def test_it_fails_and_names_the_file(self, first: Path, tmp_path: Path, text: str) -> None:
        tree = second(first, tmp_path)
        (tree / PYPROJECT).write_text(text, encoding="utf-8")

        done = names_run(tree)

        assert done.returncode != 0
        assert f"The dependency tables of {tree}/{PYPROJECT} could not be read" in (
            done.stderr.splitlines()
        )
        assert done.stdout == ""


def copy_sources(root: Path, folder: Path, text: str) -> subprocess.CompletedProcess[str]:
    """wave_copy_sources over a Containerfile with the given text."""
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "Containerfile").write_text(text, encoding="utf-8")
    return subprocess.run(
        ["bash", "-c", f'source "{root / NAMES}" && wave_copy_sources "$1"', "s", "Containerfile"],
        cwd=folder,
        capture_output=True,
        text=True,
        env={"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8"},
        timeout=60,
        check=False,
    )


# Containerfile text -> the context sources its COPY and ADD lines read.
READABLE = {
    "copy": ("FROM x\nCOPY a /d/\n", ["a"]),
    "several-sources": ("FROM x\nCOPY a b/ c /d/\n", ["a", "b/", "c"]),
    "add": ("FROM x\nADD a.tar /d/\n", ["a.tar"]),
    "lowercase": ("FROM x\ncopy a /d/\nadd b /d/\n", ["a", "b"]),
    "mixed-case": ("FROM x\nCoPy a /d/\n", ["a"]),
    "indented": ("FROM x\n   COPY a /d/\n", ["a"]),
    "continued": ("FROM x\nCOPY a \\\n    b \\\n    /d/\n", ["a", "b"]),
    "continued-without-a-space": ("FROM x\nCOPY a\\\nb /d/\n", ["ab"]),
    "continued-after-the-instruction": ("FROM x\nCOPY \\\n  a /d/\n", ["a"]),
    "continued-with-a-comment-line": ("FROM x\nCOPY a \\\n# note\n  b /d/\n", ["a", "b"]),
    "continued-with-an-empty-line": ("FROM x\nCOPY a \\\n\n  b /d/\n", ["a", "b"]),
    "flags": ("FROM x\nCOPY --chown=1:1 --chmod=0755 --link a /d/\n", ["a"]),
    "from-a-stage": ("FROM x AS build\nFROM y\nCOPY --from=build /out /d/\n", []),
    "from-a-stage-continued": ("FROM y\nCOPY \\\n  --from=build \\\n  /out /d/\n", []),
    "run-continued-with-copy-words": ("FROM x\nRUN echo \\\n  COPY nothing /d/\n", []),
    "a-comment": ("FROM x\n# COPY nothing /d/\n", []),
    "a-cache-mount": ("FROM x\nRUN --mount=type=cache,target=/c make\n", []),
}

# Containerfile text whose sources cannot be read with certainty.
UNREADABLE = {
    "heredoc": "FROM x\nCOPY <<EOF /d/file\nhello\nEOF\n",
    "variable": "FROM x\nARG DIR\nCOPY $DIR/a /d/\n",
    "braced-variable": "FROM x\nCOPY ${DIR}/a /d/\n",
    "json-form": 'FROM x\nCOPY ["a", "/d/"]\n',
    "wildcard": "FROM x\nCOPY *.sh /d/\n",
    "url": "FROM x\nADD https://example.com/a.tar /d/\n",
    "from-without-equals": "FROM x\nCOPY --from build /out /d/\n",
    "escape-directive": "# escape=`\nFROM x\nCOPY a `\n  b /d/\n",
    "bind-mount": "FROM x\nRUN --mount=type=bind,source=a,target=/a make\n",
    "default-mount": "FROM x\nRUN --mount=source=a,target=/a make\n",
    "continued-to-the-end": "FROM x\nCOPY a \\\n",
}


class TestCopySources:
    """The COPY and ADD sources of a Containerfile, read with certainty or not at all."""

    @pytest.mark.parametrize("case", READABLE)
    def test_it_reads_every_source(self, first: Path, tmp_path: Path, case: str) -> None:
        text, sources = READABLE[case]

        done = copy_sources(first, tmp_path / "context", text)

        assert done.returncode == 0, done.stderr
        assert done.stdout.splitlines() == sources

    @pytest.mark.parametrize("case", UNREADABLE)
    def test_a_form_it_cannot_read_fails(self, first: Path, tmp_path: Path, case: str) -> None:
        done = copy_sources(first, tmp_path / "context", UNREADABLE[case])

        assert done.returncode != 0, done.stdout
        assert "The build sources of Containerfile cannot be read: " in done.stderr

    def test_a_service_containerfile_it_cannot_read_gives_no_name(
        self, first: Path, tmp_path: Path
    ) -> None:
        tree = second(first, tmp_path)
        with (tree / SERVICES / "sshd" / "Containerfile").open("a", encoding="utf-8") as handle:
            handle.write("COPY <<EOF /etc/motd\nhello\nEOF\n")

        done = names_run(tree)

        assert done.returncode != 0
        assert done.stdout == ""
        assert "The build sources of " in done.stderr

    @pytest.mark.parametrize(
        ("containerfile", "sources"),
        [
            # backend/ is copied whole, but only its dependency files outlast the build.
            ("scripts/images/Containerfile", ["backend/", "scripts/lib/fetch-remote-wheels.sh"]),
            ("scripts/images/Containerfile.e2e", []),
        ],
        ids=["ci", "e2e"],
    )
    def test_the_ci_and_e2e_builds_copy_only_what_their_fixed_inputs_cover(
        self, first: Path, tmp_path: Path, containerfile: str, sources: list[str]
    ) -> None:
        text = (CLONE / containerfile).read_text(encoding="utf-8")

        done = copy_sources(first, tmp_path / "context", text)

        assert done.returncode == 0, done.stderr
        assert done.stdout.splitlines() == sources


@pytest.fixture
def build_tree(tmp_path: Path) -> Repo:
    tree = Repo(tmp_path / "repo")
    tree.write("Containerfile", ["FROM scratch"])
    return image_tree(tree)


@pytest.fixture
def podman(tmp_path: Path) -> Stubs:
    tools = Stubs(tmp_path / "stubs")
    store_podman(tools)
    return tools


ONE = "localhost/wave-ci:0123456789abcdef"
OTHER = "localhost/wave-ci:fedcba9876543210"


def build_env(tmp_path: Path, stubs: Stubs, **extra: str) -> dict[str, str]:
    runtime = tmp_path / "runtime"
    runtime.mkdir(exist_ok=True)
    return stub_env(tmp_path, stubs, XDG_RUNTIME_DIR=str(runtime), **extra)


def start_build(tree: Repo, env: dict[str, str], image: str) -> subprocess.Popen[str]:
    """One caller asking for an image, as a check does."""
    script = f'source "{tree.root / NAMES}" && wave_image_build "$1" -f Containerfile .'
    return subprocess.Popen(
        ["bash", "-c", script, "caller", image],
        cwd=tree.root,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )


def build(tree: Repo, env: dict[str, str], image: str) -> int:
    caller = start_build(tree, env, image)
    caller.communicate(timeout=60)
    return caller.returncode


class TestBuild:
    """wave_image_build builds a missing image once under its own name, and touches no other."""

    def test_two_callers_at_once_make_one_build(
        self, build_tree: Repo, podman: Stubs, tmp_path: Path
    ) -> None:
        env = build_env(tmp_path, podman, STUB_BUILD_SECONDS="1")

        callers = [start_build(build_tree, env, ONE) for _ in range(2)]
        codes = [caller.wait(timeout=60) for caller in callers]

        assert codes == [0, 0]
        assert [built_tag(call) for call in builds(podman)] == [ONE]
        assert ONE in store(podman)["images"]

    def test_an_image_in_the_store_is_not_built_again(
        self, build_tree: Repo, podman: Stubs, tmp_path: Path
    ) -> None:
        seed(podman, {ONE: 10})

        assert build(build_tree, build_env(tmp_path, podman), ONE) == 0
        assert builds(podman) == []

    def test_the_build_gets_the_name_and_the_arguments(
        self, build_tree: Repo, podman: Stubs, tmp_path: Path
    ) -> None:
        build(build_tree, build_env(tmp_path, podman), ONE)

        assert [call.args for call in builds(podman)] == [
            ["build", "-t", ONE, "-f", "Containerfile", "."]
        ]

    def test_a_second_name_is_built_without_touching_the_first(
        self, build_tree: Repo, podman: Stubs, tmp_path: Path
    ) -> None:
        env = build_env(tmp_path, podman)
        build(build_tree, env, ONE)
        before = store(podman)["images"][ONE]

        assert build(build_tree, env, OTHER) == 0
        images = store(podman)["images"]
        assert images[ONE] == before
        assert OTHER in images

    def test_no_image_is_removed_or_renamed(
        self, build_tree: Repo, podman: Stubs, tmp_path: Path
    ) -> None:
        env = build_env(tmp_path, podman, STUB_BUILD_SECONDS="0.5")
        callers = [start_build(build_tree, env, image) for image in (ONE, ONE, OTHER)]
        for caller in callers:
            caller.wait(timeout=60)

        assert image_changes(podman) == []
        assert sorted(built_tag(call) for call in builds(podman)) == sorted([ONE, OTHER])

    def test_a_failed_build_fails_and_frees_the_lock(
        self, build_tree: Repo, podman: Stubs, tmp_path: Path
    ) -> None:
        env = build_env(tmp_path, podman)

        assert build(build_tree, {**env, "STUB_FAIL": "podman-build"}, ONE) != 0
        locks = sorted(lock_dir(env).iterdir())
        assert len(locks) == 1
        free = subprocess.run(["flock", "-n", str(locks[0]), "true"], check=False)
        assert free.returncode == 0
        assert build(build_tree, env, ONE) == 0
        assert ONE in store(podman)["images"]

    def test_a_failed_build_frees_the_lock_while_the_caller_runs_on(
        self, build_tree: Repo, podman: Stubs, tmp_path: Path
    ) -> None:
        env = build_env(tmp_path, podman, STUB_FAIL="podman-build")
        lock = lock_dir(env) / f"{ONE.replace('/', '_').replace(':', '_')}.lock"
        script = (
            f'source "{build_tree.root / NAMES}"\n'
            'wave_image_build "$1" -f Containerfile . && exit 3\n'
            'if flock -n "$2" true; then echo free; else echo held; fi\n'
        )

        done = subprocess.run(
            ["bash", "-c", script, "caller", ONE, str(lock)],
            cwd=build_tree.root,
            env=env,
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )

        assert lock.is_file()
        assert done.stdout.splitlines() == ["free"], done.stderr

    def test_callers_with_and_without_a_runtime_folder_make_one_build(
        self, build_tree: Repo, podman: Stubs, tmp_path: Path
    ) -> None:
        env = build_env(tmp_path, podman, STUB_BUILD_SECONDS="1")
        other_runtime = tmp_path / "other-runtime"
        other_runtime.mkdir()
        without = {k: v for k, v in env.items() if k != "XDG_RUNTIME_DIR"}
        envs = [env, {**env, "XDG_RUNTIME_DIR": str(other_runtime)}, without]

        callers = [start_build(build_tree, each, ONE) for each in envs]
        codes = [caller.wait(timeout=60) for caller in callers]

        assert codes == [0, 0, 0]
        assert [built_tag(call) for call in builds(podman)] == [ONE]
        assert [p.name for p in lock_dir(env).iterdir()] == [
            f"{ONE.replace('/', '_').replace(':', '_')}.lock"
        ]

    def test_a_waiting_caller_says_once_what_it_waits_for(
        self, build_tree: Repo, podman: Stubs, tmp_path: Path
    ) -> None:
        env = build_env(tmp_path, podman, STUB_BUILD_SECONDS="2")
        lock = lock_dir(env) / f"{ONE.replace('/', '_').replace(':', '_')}.lock"
        first_caller = start_build(build_tree, env, ONE)
        deadline = time.monotonic() + 30
        while not (
            lock.is_file() and subprocess.run(["flock", "-n", str(lock), "true"]).returncode
        ):
            assert time.monotonic() < deadline, "the first caller never took the lock"
            time.sleep(0.05)

        second_caller = start_build(build_tree, env, ONE)
        waiting, _ = second_caller.communicate(timeout=60)
        building, _ = first_caller.communicate(timeout=60)

        line = f"⏳ Waiting for another build of {ONE} ..."
        assert waiting.splitlines().count(line) == 1, waiting
        assert line not in building.splitlines()
        assert [built_tag(call) for call in builds(podman)] == [ONE]


def ready(tree: Repo, env: dict[str, str], function: str) -> subprocess.CompletedProcess[str]:
    script = f'source "{tree.root / NAMES}" && {function}'
    return subprocess.run(
        ["bash", "-c", script],
        cwd=tree.root,
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )


class TestReady:
    """The ready functions print the tree's name alone, building the image first when missing."""

    @pytest.mark.parametrize(
        ("function", "repo"),
        [("wave_ci_image_ready", "wave-ci"), ("wave_e2e_image_ready", "wave-e2e")],
        ids=["ci", "e2e"],
    )
    def test_a_present_image_is_named_and_not_built(
        self, build_tree: Repo, podman: Stubs, tmp_path: Path, function: str, repo: str
    ) -> None:
        names = names_by_repository(build_tree.root)
        seed(podman, {names["wave-ci"]: 10, names["wave-e2e"]: 10})

        done = ready(build_tree, build_env(tmp_path, podman), function)

        assert done.returncode == 0, done.stderr
        assert done.stdout.splitlines() == [names[repo]]
        assert builds(podman) == []

    @pytest.mark.parametrize(
        ("function", "built"),
        [("wave_ci_image_ready", ["wave-ci"]), ("wave_e2e_image_ready", ["wave-ci", "wave-e2e"])],
        ids=["ci", "e2e"],
    )
    def test_a_missing_image_is_built_and_only_the_name_is_printed(
        self, build_tree: Repo, podman: Stubs, tmp_path: Path, function: str, built: list[str]
    ) -> None:
        names = names_by_repository(build_tree.root)

        done = ready(build_tree, build_env(tmp_path, podman, PYTHON="true"), function)

        assert done.returncode == 0, done.stderr
        assert done.stdout.splitlines() == [names[built[-1]]]
        assert [built_tag(call) for call in builds(podman)] == [names[r] for r in built]

    @pytest.mark.parametrize("function", ["wave_ci_image_ready", "wave_e2e_image_ready"])
    def test_a_failed_build_fails_with_no_name(
        self, build_tree: Repo, podman: Stubs, tmp_path: Path, function: str
    ) -> None:
        env = build_env(tmp_path, podman, PYTHON="true", STUB_FAIL="podman-build")

        done = ready(build_tree, env, function)

        assert done.returncode != 0
        assert done.stdout == ""
