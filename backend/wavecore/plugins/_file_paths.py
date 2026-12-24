"""
Shared plugin path resolution.

One resolver for every plugin that opens a file on WAVE: artifact:// from the
run's artifacts directory, testdata:// through an ordered search of the
configured test-data directories, and a plain path made absolute. A path that
is `~` or starts with `~/` names the home folder of the user the WAVE server
runs as; any other relative plain path starts from the base a block with a
working directory passes, and otherwise from that home folder. A scheme
reference starts from its own folder, however many slashes follow the scheme,
and a `..` segment is followed wherever it leads. A write target is refused
wherever its real location lands inside the Test Data area: the Test Data
storage zone or a configured test data root. A target that is deleted or moved
away is refused when it is the run's artifacts folder itself.
"""

import fnmatch
import os
from contextlib import suppress
from pathlib import Path
from typing import Any

from wavecore.api.services.storage_paths import get_testdata_storage_path
from wavecore.plugins._tls_material import is_pem

_SCHEME_ARTIFACT = "artifact://"
_SCHEME_TESTDATA = "testdata://"
_TLS_FILE_ROWS = ("ca_cert", "client_cert", "client_key")
_READ_ONLY_MESSAGE = (
    "testdata:// paths are read-only. Cannot write, move, or delete testdata files."
)
_ARTIFACTS_FOLDER_MESSAGE = (
    "artifact:// is the run's artifacts folder and cannot be deleted or moved"
)
_NO_HOME_MESSAGE = (
    "A relative path needs a home folder, and the user WAVE runs as has none: {path}. "
    "Use an absolute path, artifact:// or testdata://."
)


class NoHomeFolderError(ValueError):
    """A path needs the home folder, and the account WAVE runs as has none (REQ-3.4.3.12)."""


def home_folder() -> Path:
    """The home folder of the operating-system user the WAVE server runs as."""
    return Path.home()


def _home_for(path: str, checks_home: bool) -> Path:
    """The home folder a Block path needs; refused by name when the account has none."""
    if not checks_home:
        return home_folder()
    try:
        home = home_folder()
    except RuntimeError:
        home = None
    if home is None or not home.is_dir():
        raise NoHomeFolderError(_NO_HOME_MESSAGE.format(path=path))
    return home


def _after_home_shorthand(path: str) -> str | None:
    """What follows a leading `~` or `~/`; None when the path does not start with the shorthand."""
    if path == "~" or path.startswith("~/"):
        return path[1:].lstrip("/")
    return None


def plain_path(path: str, base: str | None = None, *, checks_home: bool = True) -> Path:
    """A plain path made absolute with `..` collapsed; `~` is home, relative starts at base or home.

    ``checks_home=False`` is for callers that are not Blocks: they skip the no-home refusal.
    """
    rest = _after_home_shorthand(path)
    if rest is not None:
        path = os.path.join(_home_for(path, checks_home), rest)
    elif not os.path.isabs(path):
        path = os.path.join(base or _home_for(path, checks_home), path)
    return Path(os.path.abspath(path))


def has_plugin_scheme(path: str) -> bool:
    """True when the reference names one of the plugin path schemes."""
    return path.startswith((_SCHEME_ARTIFACT, _SCHEME_TESTDATA))


def scheme_basename(path: str) -> str:
    """The file name a reference points at, with any scheme prefix removed."""
    for scheme in (_SCHEME_ARTIFACT, _SCHEME_TESTDATA):
        if path.startswith(scheme):
            path = path[len(scheme) :]
            break
    return os.path.basename(path)


def scheme_relative_path(path: str) -> str:
    """What a scheme reference names inside its folder; leading slashes never leave it."""
    return path.partition("://")[2].lstrip("/")


def _resolve_artifact(path: str, artifacts_dir: str | None, removes: bool) -> Path:
    if not artifacts_dir:
        raise ValueError(
            "artifact:// scheme requires artifacts directory, but none configured in context"
        )
    folder = Path(artifacts_dir).resolve()
    resolved = (folder / scheme_relative_path(path)).resolve()
    if removes and resolved == folder:
        raise ValueError(_ARTIFACTS_FOLDER_MESSAGE)
    return resolved


def _resolve_testdata(path: str, testdata_dirs: list[str] | None, read_only_ok: bool) -> Path:
    if not read_only_ok:
        raise ValueError(_READ_ONLY_MESSAGE)
    if not testdata_dirs:
        raise ValueError(
            "testdata:// scheme requires test data directories, but none configured in context"
        )
    relative = scheme_relative_path(path)
    for directory in testdata_dirs:
        candidate = (Path(directory).resolve() / relative).resolve()
        if candidate.exists():
            return candidate
    searched = [os.path.join(directory, relative) for directory in testdata_dirs]
    raise FileNotFoundError(
        f"testdata file not found: {path}\nSearched paths: {', '.join(searched)}"
    )


def _refuse_testdata_target(resolved: Path, testdata_dirs: list[str] | None) -> None:
    """A write target may not land in the Test Data area, whatever form the reference took."""
    real = resolved.resolve()
    roots = [get_testdata_storage_path(), *(Path(directory) for directory in testdata_dirs or [])]
    if any(real.is_relative_to(root.resolve()) for root in roots):
        raise ValueError(_READ_ONLY_MESSAGE)


def resolve_plugin_path(
    path: str,
    artifacts_dir: str | None,
    testdata_dirs: list[str] | None,
    *,
    read_only_ok: bool,
    removes: bool = False,
    base: str | None = None,
) -> Path:
    """Resolve a plugin file reference to an absolute path.

    Existence is checked only for testdata://, whose ordered search is defined
    by which candidate exists; the caller owns the "not found" message for the
    other forms. The write flavor (``read_only_ok=False``) refuses any target in
    the Test Data area; the removal flavor (``removes=True``), for a target that
    is deleted or moved away, also refuses the run's artifacts folder itself.
    ``base`` is where a relative plain path starts; without it, the home folder.
    """
    if path.startswith(_SCHEME_ARTIFACT):
        resolved = _resolve_artifact(path, artifacts_dir, removes)
    elif path.startswith(_SCHEME_TESTDATA):
        resolved = _resolve_testdata(path, testdata_dirs, read_only_ok)
    else:
        resolved = plain_path(path, base)
    if not read_only_ok:
        _refuse_testdata_target(resolved, testdata_dirs)
    return resolved


def with_tls_files(
    rows: dict[str, Any], artifacts_dir: str | None, testdata_dirs: list[str] | None
) -> dict[str, Any]:
    """The rows with the PEM text of each TLS file a scheme reference names (REQ-4.5.16).

    A reference to no file stays as written and any other file becomes its path, so the reader
    refuses it by name.
    """
    located = dict(rows)
    for row in _TLS_FILE_ROWS:
        reference = str(rows.get(row) or "").strip()
        if not has_plugin_scheme(reference):
            continue
        located[row] = reference
        with suppress(OSError, ValueError):
            path = resolve_plugin_path(reference, artifacts_dir, testdata_dirs, read_only_ok=True)
            if path.is_file():
                located[row] = str(path)
                text = path.read_text(encoding="utf-8")
                located[row] = text if is_pem(text) else str(path)
    return located


def has_wildcard(text: str) -> bool:
    return any(character in text for character in "*?[")


def name_matches(name: str, pattern: str) -> bool:
    """One name against one pattern; a dot name needs a pattern that starts with a dot."""
    if name.startswith(".") and not pattern.startswith("."):
        return False
    return fnmatch.fnmatchcase(name, pattern)


def _matching(folders: list[Path], pattern: str) -> list[Path]:
    return [
        entry
        for folder in folders
        for entry in folder.iterdir()
        if name_matches(entry.name, pattern)
    ]


def resolve_plugin_matches(
    pattern: str, artifacts_dir: str | None, testdata_dirs: list[str] | None
) -> list[Path]:
    """Every existing WAVE path a wildcard reference names, sorted."""
    segments = pattern.split("/")
    first = next(index for index, segment in enumerate(segments) if has_wildcard(segment))
    tail = segments[first:]
    fixed = pattern[: len(pattern) - len("/".join(tail))]
    try:
        folder = resolve_plugin_path(fixed, artifacts_dir, testdata_dirs, read_only_ok=True)
    except FileNotFoundError:
        return []
    folders = [folder] if folder.is_dir() else []
    for segment in tail[:-1]:
        # Links are not followed from one wildcard segment into the next.
        folders = [
            entry
            for entry in _matching(folders, segment)
            if entry.is_dir() and not entry.is_symlink()
        ]
    return sorted(_matching(folders, tail[-1]))
