"""File I/O over file names that are not UTF-8, on WAVE and on a remote host (REQ-4.6.9).

A name byte that is not UTF-8 shows as a backslash, an x and two lowercase hex digits in every
name and path the block gives back or logs; a name that is valid UTF-8 shows unchanged. Every
path, Source and Destination row reads \\x and two hex digits from 80 to ff back as that one
byte, so a listed name works as is in the next block (REQ-3.4.1.10). The same core runs on
WAVE, called directly as the remote worker calls it, and inside the built bundle a remote host
runs.
"""

import os
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock

import pytest

from tests.core.remote_exec.test_bundle import _run_bundle_lines
from wavecore.plugins import _file_ops
from wavecore.plugins.file_io import FileIOPlugin

LATIN1 = b"\x63af\xe9.txt"
UTF8 = "café.txt".encode()
LATIN1_SHOWN = "\x63af\\xe9.txt"
CONTENT = "hello\n"


class Recorder(list[tuple[str, str]]):
    """The log callable the core is handed; keeps every (level, message)."""

    def __call__(self, level: str, message: str) -> None:
        self.append((level, message))


def seed(folder: Path, *names: bytes) -> list[bytes]:
    """Files under raw byte names, each holding CONTENT; answers the folder's listing."""
    folder.mkdir(parents=True, exist_ok=True)
    for name in names:
        with open(os.path.join(os.fsencode(folder), name), "wb") as handle:
            handle.write(CONTENT.encode())
    return names_in(folder)


def names_in(folder: Path) -> list[bytes]:
    return sorted(os.listdir(os.fsencode(folder)))


def on_host(params: dict[str, Any], log: Recorder | None = None) -> dict[str, Any]:
    """One request through the core, as the remote worker hands it raw paths."""
    envelope = _file_ops.run(params, log if log is not None else Recorder())
    outputs: dict[str, Any] = envelope["outputs"]
    return outputs


def table_rows(table: Any) -> list[list[Any]]:
    if isinstance(table, dict):
        return [list(row) for row in table["rows"]]
    return [row.to_list() for row in table]


class TestListOnTheHost:
    """List keeps going over such names and shows each by the \\xNN form."""

    def test_a_folder_lists_every_name(self, tmp_path: Path) -> None:
        folder = tmp_path / "drop"
        assert seed(folder, LATIN1, UTF8) == sorted([LATIN1, UTF8])

        outputs = on_host({"operation": "list", "path": str(folder)})

        assert outputs["count"] == 2
        assert [row[:2] for row in table_rows(outputs["entries"])] == [
            [LATIN1_SHOWN, LATIN1_SHOWN],
            ["café.txt", "café.txt"],
        ]

    def test_include_subfolders_shows_the_name_in_its_path(self, tmp_path: Path) -> None:
        folder = tmp_path / "drop"
        assert seed(folder / "sub", LATIN1) == [LATIN1]

        outputs = on_host({"operation": "list", "path": str(folder), "recursive": True})

        assert [row[1] for row in table_rows(outputs["entries"])] == [
            "sub",
            f"sub/{LATIN1_SHOWN}",
        ]


class TestListedPathOnTheHost:
    """Every path, Source and Destination row reads the listed form back as the byte."""

    @pytest.mark.parametrize("written", ["\\xe9", "\\xE9"], ids=["lower", "upper"])
    def test_read_gives_the_file_text(self, tmp_path: Path, written: str) -> None:
        folder = tmp_path / "drop"
        assert seed(folder, LATIN1) == [LATIN1]
        log = Recorder()

        outputs = on_host({"operation": "read", "path": f"{folder}/\x63af{written}.txt"}, log)

        assert outputs == {"content": CONTENT}
        assert log == [("INFO", f"Read {len(CONTENT)} characters from {folder}/{LATIN1_SHOWN}")]

    def test_stats_reports_on_the_file(self, tmp_path: Path) -> None:
        folder = tmp_path / "drop"
        assert seed(folder, LATIN1) == [LATIN1]

        outputs = on_host({"operation": "stats", "path": f"{folder}/{LATIN1_SHOWN}", "size": True})

        assert (outputs["exists"], outputs["type"], outputs["size"]) == (True, "file", 6)

    def test_copy_takes_the_listed_source_and_names_the_destination_by_its_byte(
        self, tmp_path: Path
    ) -> None:
        folder = tmp_path / "drop"
        assert seed(folder, LATIN1) == [LATIN1]

        on_host(
            {
                "operation": "copy",
                "source": f"{folder}/{LATIN1_SHOWN}",
                "destination": f"{tmp_path}/out/{LATIN1_SHOWN}",
            }
        )

        assert names_in(tmp_path / "out") == [LATIN1]
        assert names_in(folder) == [LATIN1]

    def test_move_takes_the_listed_source(self, tmp_path: Path) -> None:
        folder = tmp_path / "drop"
        assert seed(folder, LATIN1, UTF8) == sorted([LATIN1, UTF8])

        on_host(
            {
                "operation": "move",
                "source": f"{folder}/{LATIN1_SHOWN}",
                "destination": f"{tmp_path}/out/moved.txt",
            }
        )

        assert names_in(folder) == [UTF8]
        assert (tmp_path / "out" / "moved.txt").read_text(encoding="utf-8") == CONTENT

    def test_delete_removes_the_listed_file_only(self, tmp_path: Path) -> None:
        folder = tmp_path / "drop"
        assert seed(folder, LATIN1, UTF8) == sorted([LATIN1, UTF8])

        on_host({"operation": "delete", "path": f"{folder}/{LATIN1_SHOWN}"})

        assert names_in(folder) == [UTF8]

    def test_write_names_the_file_by_its_byte(self, tmp_path: Path) -> None:
        on_host({"operation": "write", "path": f"{tmp_path}/{LATIN1_SHOWN}", "content": CONTENT})

        assert names_in(tmp_path) == [LATIN1]

    def test_create_folder_names_the_folder_by_its_byte(self, tmp_path: Path) -> None:
        on_host({"operation": "create_folder", "path": f"{tmp_path}/\x63af\\xe9"})

        assert names_in(tmp_path) == [b"\x63af\xe9"]


class TestOtherBackslashes:
    """Only \\x with two hex digits from 80 to ff names a byte; any other backslash stays typed."""

    @pytest.mark.parametrize("name", ["\\x41.txt", "a\\b.txt", "\\x7f.txt"])
    def test_read_finds_the_name_as_typed(self, tmp_path: Path, name: str) -> None:
        (tmp_path / name).write_text(CONTENT, encoding="utf-8")

        outputs = on_host({"operation": "read", "path": str(tmp_path / name)})

        assert outputs == {"content": CONTENT}


class TestOnWave:
    """File I/O on WAVE reads and shows names as on a remote host (REQ-3.4.1.10)."""

    async def test_list_then_read_of_the_listed_artifact_path(self, tmp_path: Path) -> None:
        artifacts = tmp_path / "artifacts"
        assert seed(artifacts / "drop", LATIN1, UTF8) == sorted([LATIN1, UTF8])
        plugin = FileIOPlugin()

        listed = await plugin.execute(
            _context({"operation": "list", "path": "artifact://drop"}, artifacts)
        )
        name = table_rows(listed["entries"])[0][1]
        assert name == LATIN1_SHOWN

        read = await plugin.execute(
            _context({"operation": "read", "path": f"artifact://drop/{name}"}, artifacts)
        )

        assert read == {"content": CONTENT}

    async def test_copy_and_delete_by_the_listed_absolute_path(self, tmp_path: Path) -> None:
        artifacts = tmp_path / "artifacts"
        folder = tmp_path / "drop"
        assert seed(folder, LATIN1) == [LATIN1]
        plugin = FileIOPlugin()

        await plugin.execute(
            _context(
                {
                    "operation": "copy",
                    "source": f"{folder}/{LATIN1_SHOWN}",
                    "destination": f"artifact://{LATIN1_SHOWN}",
                },
                artifacts,
            )
        )
        await plugin.execute(
            _context({"operation": "delete", "path": f"{folder}/{LATIN1_SHOWN}"}, artifacts)
        )

        assert names_in(artifacts) == [LATIN1]
        assert names_in(folder) == []


class TestInTheBundle:
    """The core the bundle carries to a remote host lists and reads such names the same way."""

    def test_list_then_read_of_the_listed_path(self, tmp_path: Path) -> None:
        folder = tmp_path / "drop"
        assert seed(folder, LATIN1) == [LATIN1]

        listed, read = _run_bundle_lines(
            [
                {
                    "plugin_id": "file-io",
                    "params": {"operation": "list", "path": str(folder)},
                    "variables": {},
                },
                {
                    "plugin_id": "file-io",
                    "params": {"operation": "read", "path": f"{folder}/{LATIN1_SHOWN}"},
                    "variables": {},
                },
            ],
            isolated=True,
        )

        assert listed["status"] == "passed", listed["error"]
        assert [row[0] for row in listed["return_value"]["outputs"]["entries"]["rows"]] == [
            LATIN1_SHOWN
        ]
        assert read["status"] == "passed", read["error"]
        assert read["return_value"]["outputs"] == {"content": CONTENT}


def _context(params: dict[str, Any], artifacts: Path) -> dict[str, Any]:
    artifacts.mkdir(exist_ok=True)
    return {
        "parameters": params,
        "variables": {},
        "logger": MagicMock(),
        "artifacts_dir": str(artifacts),
        "testdata_dirs": None,
    }
