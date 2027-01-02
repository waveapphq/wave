"""The standard-library File I/O core shared by the local block and the remote bundle.

Eight synchronous operations on file paths (REQ-3.4.1.10): read, write, copy,
move, delete, stats, list_entries and create_folder. Each returns the block's
outputs for that operation and raises the exact execution messages. run
dispatches one request against raw paths, refuses a WAVE-side scheme and
normalizes every path before touching the disk, applies the block's defaults,
logs through the callable it is handed and answers the result envelope the
bundle materializes. A name byte that is not UTF-8 shows as \\xNN in every name,
path and message, and a path row reads \\xNN back as that byte (REQ-4.6.9).
Standard library only, and no name the remote interpreter floor lacks.
"""

import hashlib
import os
import re
import shutil
from collections.abc import Callable, Iterator
from datetime import datetime, timezone
from typing import Any

Log = Callable[[str, str], None]
# Compiles the List pattern to what its search runs on; WAVE gives one of its own.
MatcherOf = Callable[[str], Any]

_DIGEST_CHUNK = 1 << 20
_WAVE_SCHEMES = ("testdata://", "artifact://")
# os decodes a name byte that is not UTF-8 to a lone surrogate (surrogateescape).
_ESCAPED_BYTE = re.compile("[\udc80-\udcff]")
_SHOWN_BYTE = re.compile(r"\\x([89a-fA-F][0-9a-fA-F])")
# The served description of every path row that reads the shown form back (REQ-4.6.9).
NAME_BYTES_SENTENCE = (
    "A name byte that is not UTF-8 shows as \\xNN, and \\xNN here reads back as that byte."
)
_PATH_ROWS = {
    "read": ("path",),
    "write": ("path",),
    "copy": ("source", "destination"),
    "move": ("source", "destination"),
    "delete": ("path",),
    "stats": ("path",),
    "list": ("path",),
    "create_folder": ("path",),
}
_STAT_COLUMN_TYPES = {
    "exists": "boolean",
    "type": "string",
    "modified": "string",
    "size": "integer",
    "checksum": "string",
}
_LIST_COLUMNS = [
    ("name", "string"),
    ("path", "string"),
    ("type", "string"),
    ("modified", "string"),
]


def shown(text: str) -> str:
    """The text with each name byte that is not UTF-8 written as \\x and two lowercase hex."""
    return _ESCAPED_BYTE.sub(lambda match: f"\\x{ord(match.group()) - 0xDC00:02x}", text)


def from_shown(text: str) -> str:
    """A path row's text with each \\x and two hex digits from 80 to ff read as that one byte."""
    return _SHOWN_BYTE.sub(lambda match: chr(0xDC00 + int(match.group(1), 16)), text)


def refuse_wave_scheme(path: str) -> None:
    """A WAVE-side scheme names nothing on the remote host, so it is refused untouched."""
    for scheme in _WAVE_SCHEMES:
        if path.startswith(scheme):
            raise ValueError(
                f"{scheme} paths are not available on the remote host - "
                "use an absolute or relative path on the remote host"
            )


def local_path(path: str) -> str:
    """The path made absolute, `~` as home, `..` collapsed, as on WAVE; WAVE schemes are refused."""
    refuse_wave_scheme(path)
    if path == "~" or path.startswith("~/"):
        path = os.path.expanduser(path)
    return os.path.abspath(path)


def _table(columns: list[tuple[str, str]], rows: list[list[Any]]) -> dict[str, Any]:
    return {
        "__wave_type": "table",
        "columns": [{"name": name, "type": kind} for name, kind in columns],
        "rows": rows,
    }


def iso_modified(mtime: float) -> str:
    # The UTC constant alias is 3.11+; the remote bundle runs on 3.10 hosts (keep timezone.utc).
    return datetime.fromtimestamp(mtime, timezone.utc).isoformat()


def _digest(path: str, algorithm: str) -> str:
    digest = hashlib.new(algorithm)
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(_DIGEST_CHUNK), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _ensure_parent(path: str) -> None:
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)


def _copy_tree(source: str, destination: str) -> None:
    """Merge ``source`` into ``destination``; files are replaced, other entries kept."""
    waiting = [(source, destination)]
    while waiting:
        folder, copied = waiting.pop()
        with os.scandir(folder) as entries:
            children = list(entries)
        os.makedirs(copied, exist_ok=True)
        for entry in children:
            target = os.path.join(copied, entry.name)
            if entry.is_dir():
                waiting.append((entry.path, target))
            else:
                shutil.copyfile(entry.path, target)


def _check_transfer(source: str, destination: str, if_exists: str) -> None:
    if not os.path.exists(source):
        raise FileNotFoundError(shown(f"Source not found: {source}"))
    if os.path.isdir(destination) and not os.path.isdir(source):
        raise IsADirectoryError(shown(f"Destination is a folder: {destination}"))
    if if_exists == "fail" and os.path.exists(destination):
        raise FileExistsError(shown(f"Destination exists and if_exists=fail: {destination}"))


def read(path: str) -> dict[str, Any]:
    """The file's text as UTF-8, a leading byte-order mark dropped."""
    if not os.path.isfile(path):
        raise FileNotFoundError(shown(f"File not found: {path}"))
    with open(path, "rb") as handle:
        raw = handle.read()
    try:
        return {"content": raw.decode("utf-8-sig")}
    except UnicodeDecodeError as error:
        raise ValueError(shown(f"File is not UTF-8 text: {path}")) from error


def write(path: str, content: str, if_exists: str) -> dict[str, Any]:
    """Write UTF-8 text, creating missing parents; replace, append or fail on an existing file."""
    if os.path.isdir(path):
        raise IsADirectoryError(shown(f"Destination is a folder: {path}"))
    if if_exists == "fail" and os.path.exists(path):
        raise FileExistsError(shown(f"File exists and if_exists=fail: {path}"))
    _ensure_parent(path)
    mode = "a" if if_exists == "append" else "w"
    with open(path, mode, encoding="utf-8", newline="") as handle:
        handle.write(content)
    return {}


def copy(source: str, destination: str, if_exists: str) -> dict[str, Any]:
    """Copy a file or folder to the full target path; a folder merges under overwrite."""
    _check_transfer(source, destination, if_exists)
    _ensure_parent(destination)
    if os.path.isdir(source):
        _copy_tree(source, destination)
    else:
        shutil.copyfile(source, destination)
    return {}


def move(source: str, destination: str, if_exists: str) -> dict[str, Any]:
    """Copy semantics, then the source is removed; a same-filesystem move is a rename."""
    _check_transfer(source, destination, if_exists)
    _ensure_parent(destination)
    if os.path.isdir(source) and os.path.isdir(destination):
        _copy_tree(source, destination)
        shutil.rmtree(source)
    else:
        shutil.move(source, destination)
    return {}


def delete(path: str, missing_ok: bool) -> dict[str, Any]:
    """Unlink a file or remove a folder with everything inside it."""
    if os.path.isdir(path) and not os.path.islink(path):
        shutil.rmtree(path)
    elif os.path.lexists(path):
        os.remove(path)
    elif not missing_ok:
        raise FileNotFoundError(shown(f"Nothing to delete: {path}"))
    return {}


def _folder_size(folder: str) -> int:
    """Bytes of every file below a folder, at every depth; unreadable entries count as nothing."""
    total = 0
    waiting = [folder]
    while waiting:
        try:
            with os.scandir(waiting.pop()) as entries:
                for entry in entries:
                    if entry.is_symlink():
                        continue
                    if entry.is_dir():
                        waiting.append(entry.path)
                    else:
                        total += entry.stat().st_size
        except OSError:
            continue
    return total


def _stat_values(path: str, size: bool, checksum: str) -> dict[str, Any]:
    exists = os.path.exists(path)
    is_file = os.path.isfile(path)
    kind = ""
    if exists:
        kind = "file" if is_file else "folder"
    values: dict[str, Any] = {
        "exists": exists,
        "type": kind,
        "modified": iso_modified(os.stat(path).st_mtime) if exists else "",
    }
    if size:
        values["size"] = _entry_size(path, is_file) if exists else 0
    if checksum != "none":
        values["checksum"] = _digest(path, checksum) if is_file else ""
    return values


def _entry_size(path: str, is_file: bool) -> int:
    """A file's own bytes, or everything a folder holds."""
    return os.path.getsize(path) if is_file else _folder_size(path)


def stats(path: str, size: bool, checksum: str, output_format: str) -> dict[str, Any]:
    """Whether the path is there and what it is; never fails on a missing path."""
    values = _stat_values(path, size, checksum)
    if output_format == "map":
        return {"stats": values}
    if output_format == "table":
        columns = [(name, _STAT_COLUMN_TYPES[name]) for name in values]
        return {"stats": _table(columns, [list(values.values())])}
    return values


def _walk(folder: str, prefix: str, recursive: bool) -> Iterator[tuple[os.DirEntry[str], str]]:
    """Every listable entry below ``folder`` with its posix path relative to the listed root."""
    waiting = [(folder, prefix)]
    while waiting:
        folder, prefix = waiting.pop()
        with os.scandir(folder) as entries:
            for entry in entries:
                if entry.is_symlink():
                    continue
                is_dir = entry.is_dir()
                if is_dir and entry.name.startswith("."):
                    continue
                relative = prefix + entry.name
                yield entry, relative
                if is_dir and recursive:
                    waiting.append((entry.path, relative + "/"))


def _entry_row(entry: os.DirEntry[str], relative: str, size: bool) -> list[Any]:
    is_dir = entry.is_dir()
    row: list[Any] = [
        shown(entry.name),
        shown(relative),
        "folder" if is_dir else "file",
        iso_modified(entry.stat().st_mtime),
    ]
    if size:
        row.append(_folder_size(entry.path) if is_dir else entry.stat().st_size)
    return row


def list_entries(
    path: str,
    pattern: str,
    recursive: bool,
    size: bool,
    matcher: MatcherOf = re.compile,
) -> dict[str, Any]:
    """The folder's entries as a table sorted by path, plus their count."""
    if not os.path.isdir(path):
        raise FileNotFoundError(shown(f"Folder not found: {path}"))
    wanted = matcher(pattern) if pattern else None
    rows = [
        _entry_row(entry, relative, size)
        for entry, relative in _walk(path, "", recursive)
        if wanted is None or wanted.search(entry.name)
    ]
    rows.sort(key=lambda row: row[1])
    columns = list(_LIST_COLUMNS)
    if size:
        columns.append(("size", "integer"))
    return {"entries": _table(columns, rows), "count": len(rows)}


def create_folder(path: str) -> dict[str, Any]:
    """Make the folder and its missing parents; an existing folder is not an error."""
    if os.path.lexists(path) and not os.path.isdir(path):
        raise NotADirectoryError(shown(f"Not a folder: {path}"))
    os.makedirs(path, exist_ok=True)
    return {}


def _run_read(params: dict[str, Any], log: Log) -> dict[str, Any]:
    path = params["path"]
    outputs = read(path)
    log("INFO", f"Read {len(outputs['content'])} characters from {path}")
    return outputs


def _run_write(params: dict[str, Any], log: Log) -> dict[str, Any]:
    path = params["path"]
    content = params["content"]
    outputs = write(path, content, params.get("if_exists") or "overwrite")
    log("INFO", f"Wrote {len(content)} characters to {path}")
    return outputs


def _run_copy(params: dict[str, Any], log: Log) -> dict[str, Any]:
    source, destination = params["source"], params["destination"]
    outputs = copy(source, destination, params.get("if_exists") or "overwrite")
    log("INFO", f"Copied {source} to {destination}")
    return outputs


def _run_move(params: dict[str, Any], log: Log) -> dict[str, Any]:
    source, destination = params["source"], params["destination"]
    outputs = move(source, destination, params.get("if_exists") or "overwrite")
    log("INFO", f"Moved {source} to {destination}")
    return outputs


def _run_delete(params: dict[str, Any], log: Log) -> dict[str, Any]:
    path = params["path"]
    existed = os.path.lexists(path)
    outputs = delete(path, bool(params.get("missing_ok")))
    log("INFO", f"Deleted {path}" if existed else f"Nothing to delete: {path}")
    return outputs


def _run_stats(params: dict[str, Any], log: Log) -> dict[str, Any]:
    path = params["path"]
    outputs = stats(
        path,
        bool(params.get("size")),
        params.get("checksum") or "none",
        params.get("output_format") or "individual",
    )
    log("INFO", f"Reported stats for {path}")
    return outputs


def _run_list(params: dict[str, Any], log: Log, matcher: MatcherOf = re.compile) -> dict[str, Any]:
    path = params["path"]
    outputs = list_entries(
        path,
        params.get("pattern") or "",
        bool(params.get("recursive")),
        bool(params.get("size")),
        matcher,
    )
    log("INFO", f"Listed {outputs['count']} entries in {path}")
    return outputs


def _run_create_folder(params: dict[str, Any], log: Log) -> dict[str, Any]:
    path = params["path"]
    existed = os.path.isdir(path)
    outputs = create_folder(path)
    log("INFO", f"Folder already exists: {path}" if existed else f"Created folder {path}")
    return outputs


_RUNNERS: dict[str, Callable[[dict[str, Any], Log], dict[str, Any]]] = {
    "read": _run_read,
    "write": _run_write,
    "copy": _run_copy,
    "move": _run_move,
    "delete": _run_delete,
    "stats": _run_stats,
    "create_folder": _run_create_folder,
}


def run_resolved(
    params: dict[str, Any], log: Log, matcher: MatcherOf = re.compile
) -> dict[str, Any]:
    """One request on paths already read and resolved, answered as the result envelope."""

    def shown_log(level: str, message: str) -> None:
        log(level, shown(message))

    if params["operation"] == "list":
        outputs = _run_list(params, shown_log, matcher)
    else:
        outputs = _RUNNERS[params["operation"]](params, shown_log)
    return {"__wave_type": "result", "outputs": outputs, "secrets": []}


def run(params: dict[str, Any], log: Log) -> dict[str, Any]:
    """Worker entry: one request on raw paths, answered as the result envelope."""
    rows = _PATH_ROWS[params["operation"]]
    paths = {name: local_path(from_shown(params[name])) for name in rows}
    return run_resolved({**params, **paths}, log)
