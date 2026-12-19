"""The test images' inputs in a work tree and a stand-in podman that keeps an image store."""

import hashlib
import json
import shutil
import subprocess
from pathlib import Path
from typing import Any

from tests.scripts.script_support import CLONE, PODMAN_BODY, Call, Repo, Stubs, copy_from_clone

NAMES = "scripts/images/image-names.sh"
BUILD_CI = "scripts/images/build-ci-image.sh"
BUILD_E2E = "scripts/images/build-e2e-image.sh"
CLEANUP = "scripts/images/remove-unused-images.sh"
FETCH = "scripts/lib/fetch-remote-wheels.sh"
CI_INPUTS = [
    "scripts/images/Containerfile",
    "backend/pyproject.toml",
    "backend/poetry.lock",
    "backend/vendor/wheels.lock",
    FETCH,
]
SERVICE_FOLDERS = ["tests/e2e/services", "tests/e2e/simulators/https"]
# The service images of the stack, in the order image-names.sh lists them.
SERVICES = [
    "sshd",
    "http-target",
    "tls-lab",
    "http-proxy",
    "kwok",
    "k8s-stub",
    "k8s-gateway",
    "netcat-target",
    "postgres",
    "mariadb",
    "oracle-tls",
    "mssql",
    "opensearch",
    "opensearch-gateway",
    "oci-registry",
]
# Repository names without the localhost/ prefix, in the order image-names.sh prints them.
REPOSITORIES = ["wave-ci", "wave-e2e", *[f"wave-e2e-{service}" for service in SERVICES]]
NAME_PATTERN = r"localhost/(?P<repo>wave-[a-z0-9-]+):(?P<tag>[0-9a-f]{16})"
# A fetch of the remote host wheels that downloads nothing.
NO_FETCH = {"PYTHON": "true"}

# podman that keeps images and containers in images.json beside the call log: `build -t` adds
# an image after STUB_BUILD_SECONDS, `rmi` refuses an image a container uses, as podman does.
PODMAN_STORE = (
    """
import fcntl
import hashlib

STORE = os.path.join(os.path.dirname(os.environ["STUB_LOG"]), "images.json")


def state(change=None):
    with open(STORE, "a+", encoding="utf-8") as handle:
        fcntl.flock(handle, fcntl.LOCK_EX)
        handle.seek(0)
        data = json.loads(handle.read() or '{"images": {}, "containers": []}')
        if change is not None:
            change(data)
            handle.seek(0)
            handle.truncate()
            json.dump(data, handle)
        return data


def render(fields):
    text = ARGS[ARGS.index("--format") + 1] if "--format" in ARGS else "{{.Repository}}:{{.Tag}}"
    for key, value in fields.items():
        text = text.replace("{{." + key + "}}", value)
    return text


def uses(container, name, image):
    return container["image"] == name or container["id"] == image["id"]


if ARGS[:2] == ["image", "exists"]:
    sys.exit(0 if ARGS[2] in state()["images"] else 1)
if ARGS[:1] == ["build"]:
    tag = ARGS[ARGS.index("-t") + 1]
    time.sleep(float(os.environ.get("STUB_BUILD_SECONDS", "0")))
    if "podman-build" in FAIL:
        sys.exit(1)
    made = "sha256:" + hashlib.sha256((tag + repr(time.time())).encode()).hexdigest()
    state(lambda data: data["images"].__setitem__(tag, {"id": made, "size": 1000000}))
    sys.exit(0)
if ARGS[:1] == ["images"]:
    for name, image in sorted(state()["images"].items()):
        repository, tag = name.rsplit(":", 1)
        print(render({"Repository": repository, "Tag": tag, "ID": image["id"]}))
    sys.exit(0)
if ARGS[:2] == ["image", "inspect"]:
    images = state()["images"]
    if ARGS[-1] not in images:
        sys.exit(125)
    print(render({"Size": str(images[ARGS[-1]]["size"])}))
    sys.exit(0)
if ARGS[:1] == ["ps"]:
    for container in state()["containers"]:
        print(render({"Image": container["image"], "ImageID": container["id"][7:]}))
    sys.exit(0)
if ARGS[:1] == ["rmi"]:
    name = ARGS[-1]
    data = state()
    image = data["images"].get(name)
    if image is None or "podman-rmi" in FAIL:
        sys.exit(1)
    if any(uses(container, name, image) for container in data["containers"]):
        print("Error: image is in use by a container", file=sys.stderr)
        sys.exit(2)
    state(lambda data: data["images"].pop(name))
    sys.exit(0)
"""
    + PODMAN_BODY
)

# The podman calls that remove, rename or overwrite an image.
IMAGE_CHANGES = [["rmi"], ["tag"], ["untag"], ["image", "rm"], ["image", "prune"]]
IMAGE_CHANGES += [["image", "tag"], ["image", "untag"], ["system", "prune"]]


def image_id(name: str) -> str:
    return "sha256:" + hashlib.sha256(name.encode()).hexdigest()


def store_podman(stubs: Stubs) -> Path:
    return stubs.tool("podman", PODMAN_STORE)


def store_path(stubs: Stubs) -> Path:
    return stubs.log.parent / "images.json"


def seed(
    stubs: Stubs,
    images: dict[str, int],
    used: tuple[str, ...] = (),
    ids: dict[str, str] | None = None,
    used_ids: tuple[str, ...] = (),
) -> None:
    """Put images, name -> size, into the store; a container uses each name in used, and
    one started under another name uses each image ID in used_ids."""
    known = ids or {}
    containers = [{"image": n, "id": known.get(n, image_id(n))} for n in used]
    containers += [{"image": "localhost/another-name:1", "id": i} for i in used_ids]
    data = {
        "images": {n: {"id": known.get(n, image_id(n)), "size": s} for n, s in images.items()},
        "containers": containers,
    }
    store_path(stubs).write_text(json.dumps(data), encoding="utf-8")


def store(stubs: Stubs) -> dict[str, Any]:
    path = store_path(stubs)
    if not path.is_file() or not path.read_text(encoding="utf-8"):
        return {"images": {}, "containers": []}
    return dict(json.loads(path.read_text(encoding="utf-8")))


def stored(stubs: Stubs) -> set[str]:
    return set(store(stubs)["images"])


def builds(stubs: Stubs) -> list[Call]:
    return [c for c in stubs.calls("podman") if c.args[:1] == ["build"]]


def built_tag(call: Call) -> str:
    return call.args[call.args.index("-t") + 1]


def image_changes(stubs: Stubs) -> list[Call]:
    """Every podman call that removes, renames or overwrites an image."""
    calls = stubs.calls("podman")
    return [c for c in calls if any(c.args[: len(words)] == words for words in IMAGE_CHANGES)]


def copy_tree_folder(repo: Repo, folder: str) -> None:
    """Copy every file of one clone folder into the work tree at the same paths, with modes."""
    for path in sorted((CLONE / folder).rglob("*")):
        if path.is_file() and "__pycache__" not in path.parts and "node_modules" not in path.parts:
            copy_from_clone(repo, path.relative_to(CLONE).as_posix())


def copy_image_scripts(repo: Repo) -> None:
    """The scripts/images/ folder and every input of the CI and E2E images."""
    copy_tree_folder(repo, "scripts/images")
    for rel in CI_INPUTS:
        copy_from_clone(repo, rel)


def copy_service_inputs(repo: Repo) -> None:
    """Every file a service image of the stack is built from."""
    for folder in SERVICE_FOLDERS:
        copy_tree_folder(repo, folder)


def image_tree(repo: Repo) -> Repo:
    """A work tree with every image input, a backend source file and a spec."""
    copy_image_scripts(repo)
    copy_service_inputs(repo)
    repo.write("backend/wavecore/module.py", ["x = 1"])
    repo.write("tests/e2e/functional/a.spec.ts", ["// a spec"])
    return repo


def copy_clone(source: Path, target: Path) -> Path:
    """A copy of a work tree at another path, with modes."""
    shutil.copytree(source, target, symlinks=True)
    return target


def names_run(root: Path, *args: str) -> subprocess.CompletedProcess[str]:
    """Run a tree's image-names.sh with its own streams apart."""
    return subprocess.run(
        [str(root / NAMES), *args],
        cwd=root,
        capture_output=True,
        text=True,
        env={"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8"},
        timeout=60,
        check=False,
    )


def image_names(root: Path) -> list[str]:
    """Every image name the tree asks for, or none when its naming script fails."""
    done = names_run(root)
    return done.stdout.split() if done.returncode == 0 else []


def names_by_repository(root: Path) -> dict[str, str]:
    """Repository without localhost/ -> the full name the tree asks for."""
    return {name.split("/", 1)[1].rsplit(":", 1)[0]: name for name in image_names(root)}


def named_by(root: Path, function: str) -> str:
    """The name one naming function gives in the tree, or an empty text when it fails."""
    if not (root / NAMES).is_file():
        return ""
    done = subprocess.run(
        ["bash", "-c", f'source "{root / NAMES}" && {function}'],
        cwd=root,
        capture_output=True,
        text=True,
        env={"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8"},
        timeout=60,
        check=False,
    )
    return done.stdout.strip() if done.returncode == 0 else ""


def ci_image(root: Path) -> str:
    return named_by(root, "wave_ci_image")


def e2e_image(root: Path) -> str:
    return named_by(root, "wave_e2e_image")


def compose_image_variables(text: str) -> list[str]:
    """The variable each image line of compose.yaml reads, in order."""
    found = []
    for line in text.splitlines():
        stripped = line.strip()
        if stripped.startswith("image:"):
            value = stripped.removeprefix("image:").strip()
            found.append(value.removeprefix("${").split(":?", 1)[0] if "${" in value else value)
    return found


def lock_dir(env: dict[str, str]) -> Path:
    """The one lock folder of the user, whatever else the environment holds."""
    return Path(env["HOME"]) / ".cache" / "wave-image-locks"
