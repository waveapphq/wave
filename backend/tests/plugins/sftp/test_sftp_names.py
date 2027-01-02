"""SFTP over file names that are not UTF-8: shown as \\xNN, read back by a path row (REQ-4.6.9).

A name byte that is not UTF-8 shows as a backslash, an x and two lowercase hex digits in every
name, path and Summary text, and a name that is valid UTF-8 shows unchanged (REQ-3.4.1.8). The
Source of Download and Move, the Destination of Move and the Path of List, Stats, Delete and
Create folder read \\x and two hex digits from 80 to ff back as that one byte, so a listed name
works as is in the next block. Upload reads its rows as typed. A path row holding a character
UTF-8 cannot write is refused before anything is sent.
"""

import os
import re
from pathlib import Path
from typing import Any

import pytest

from tests.plugins.sftp.conftest import LogRecorder, SFTPEndpoint, rows, tree

LATIN1 = b"\x63af\xe9.txt"
UTF8 = "café.txt".encode()
MIXED = "résum".encode() + b"\xe9.txt"
LATIN1_SHOWN = "\x63af\\xe9.txt"
MIXED_SHOWN = "résum\\xe9.txt"
CONTENT = b"hello"


def exact(message: str) -> str:
    return f"^{re.escape(message)}$"


def unencodable(label: str, column: int) -> str:
    return (
        f"{label} has a character at line 1, column {column} that cannot be encoded as UTF-8, "
        "so nothing was sent to the remote host: remove or replace it"
    )


def seed(folder: Path, *names: bytes) -> list[bytes]:
    """Server files under raw byte names, each holding CONTENT; answers the folder's listing."""
    folder.mkdir(parents=True, exist_ok=True)
    for name in names:
        with open(os.path.join(os.fsencode(folder), name), "wb") as handle:
            handle.write(CONTENT)
    return sorted(os.listdir(os.fsencode(folder)))


def names_in(folder: Path) -> list[bytes]:
    return sorted(os.listdir(os.fsencode(folder)))


def column(table: Any, index: int) -> list[Any]:
    return [row[index] for row in rows(table)]


class TestList:
    """List keeps going over such names and shows each by the \\xNN form."""

    async def test_a_folder_lists_every_name(
        self, sftp_endpoint: SFTPEndpoint, log: LogRecorder
    ) -> None:
        folder = sftp_endpoint.disk("/drop")
        assert seed(folder, LATIN1, UTF8, MIXED) == sorted([LATIN1, UTF8, MIXED])

        out = await sftp_endpoint.run(sftp_endpoint.params("list", path="/drop"), log)

        assert (out["success"], out["count"]) == (True, 3)
        assert column(out["entries"], 0) == [LATIN1_SHOWN, "café.txt", MIXED_SHOWN]
        assert column(out["entries"], 1) == [
            f"/drop/{LATIN1_SHOWN}",
            "/drop/café.txt",
            f"/drop/{MIXED_SHOWN}",
        ]

    async def test_include_subfolders_lists_every_name(
        self, sftp_endpoint: SFTPEndpoint, log: LogRecorder
    ) -> None:
        assert seed(sftp_endpoint.disk("/drop/sub"), LATIN1, UTF8) == sorted([LATIN1, UTF8])

        params = sftp_endpoint.params("list", path="/drop", recursive=True)
        out = await sftp_endpoint.run(params, log)

        assert column(out["entries"], 1) == [
            "/drop/sub",
            f"/drop/sub/{LATIN1_SHOWN}",
            "/drop/sub/café.txt",
        ]

    async def test_a_wildcard_lists_every_match(
        self, sftp_endpoint: SFTPEndpoint, log: LogRecorder
    ) -> None:
        assert seed(sftp_endpoint.disk("/drop"), LATIN1, UTF8) == sorted([LATIN1, UTF8])

        out = await sftp_endpoint.run(sftp_endpoint.params("list", path="/drop/caf*"), log)

        assert column(out["entries"], 0) == [LATIN1_SHOWN, "café.txt"]


class TestListedPathReadBack:
    """A listed path works as is in Stats, Download, Move, Delete and Create folder."""

    @pytest.mark.parametrize("written", ["\\xe9", "\\xE9"], ids=["lower", "upper"])
    async def test_stats_reports_on_the_listed_file(
        self, sftp_endpoint: SFTPEndpoint, log: LogRecorder, written: str
    ) -> None:
        assert seed(sftp_endpoint.disk("/drop"), LATIN1) == [LATIN1]

        params = sftp_endpoint.params("stats", path=f"/drop/\x63af{written}.txt")
        out = await sftp_endpoint.run(params, log)

        assert (out["exists"], out["type"], out["size"]) == (True, "file", len(CONTENT))

    async def test_download_lands_the_file_under_its_original_bytes(
        self, sftp_endpoint: SFTPEndpoint, log: LogRecorder
    ) -> None:
        artifacts = sftp_endpoint.wave.artifacts
        assert seed(sftp_endpoint.disk("/drop"), LATIN1) == [LATIN1]

        params = sftp_endpoint.params("download", source=f"/drop/{LATIN1_SHOWN}")
        out = await sftp_endpoint.run(params, log)

        assert names_in(artifacts) == [LATIN1]
        assert rows(out["summary"]) == [
            [f"/drop/{LATIN1_SHOWN}", f"{artifacts}/{LATIN1_SHOWN}", len(CONTENT)]
        ]
        assert (
            "INFO",
            f"Saved artifact://{LATIN1_SHOWN} at {artifacts}/{LATIN1_SHOWN}, {len(CONTENT)} bytes",
        ) in log

    async def test_download_of_a_folder_lands_it_whole(
        self, sftp_endpoint: SFTPEndpoint, log: LogRecorder
    ) -> None:
        artifacts = sftp_endpoint.wave.artifacts
        assert seed(sftp_endpoint.disk("/drop"), LATIN1, UTF8) == sorted([LATIN1, UTF8])

        out = await sftp_endpoint.run(sftp_endpoint.params("download", source="/drop"), log)

        assert names_in(artifacts / "drop") == sorted([LATIN1, UTF8])
        assert rows(out["summary"]) == [
            [f"/drop/{LATIN1_SHOWN}", f"{artifacts}/drop/{LATIN1_SHOWN}", len(CONTENT)],
            ["/drop/café.txt", f"{artifacts}/drop/café.txt", len(CONTENT)],
        ]

    async def test_download_of_a_wildcard_brings_every_match(
        self, sftp_endpoint: SFTPEndpoint, log: LogRecorder
    ) -> None:
        artifacts = sftp_endpoint.wave.artifacts
        assert seed(sftp_endpoint.disk("/drop"), LATIN1, UTF8) == sorted([LATIN1, UTF8])

        out = await sftp_endpoint.run(sftp_endpoint.params("download", source="/drop/caf*"), log)

        assert out["success"] is True
        assert names_in(artifacts) == sorted([LATIN1, UTF8])

    async def test_move_takes_the_listed_source(
        self, sftp_endpoint: SFTPEndpoint, log: LogRecorder
    ) -> None:
        assert seed(sftp_endpoint.disk("/drop"), LATIN1, UTF8) == sorted([LATIN1, UTF8])
        sftp_endpoint.mkdir("/done")

        params = sftp_endpoint.params("move", source=f"/drop/{LATIN1_SHOWN}", destination="/done/")
        out = await sftp_endpoint.run(params, log)

        assert out["success"] is True
        assert names_in(sftp_endpoint.disk("/done")) == [LATIN1]
        assert names_in(sftp_endpoint.disk("/drop")) == [UTF8]

    async def test_move_gives_the_destination_name_its_byte(
        self, sftp_endpoint: SFTPEndpoint, log: LogRecorder
    ) -> None:
        assert seed(sftp_endpoint.disk("/drop"), UTF8) == [UTF8]

        params = sftp_endpoint.params(
            "move", source="/drop/café.txt", destination=f"/drop/{LATIN1_SHOWN}"
        )
        out = await sftp_endpoint.run(params, log)

        assert out["success"] is True
        assert names_in(sftp_endpoint.disk("/drop")) == [LATIN1]

    async def test_delete_removes_the_listed_file_only(
        self, sftp_endpoint: SFTPEndpoint, log: LogRecorder
    ) -> None:
        assert seed(sftp_endpoint.disk("/drop"), LATIN1, UTF8) == sorted([LATIN1, UTF8])

        params = sftp_endpoint.params("delete", path=f"/drop/{LATIN1_SHOWN}")
        out = await sftp_endpoint.run(params, log)

        assert out["success"] is True
        assert names_in(sftp_endpoint.disk("/drop")) == [UTF8]

    async def test_create_folder_names_the_folder_by_its_byte(
        self, sftp_endpoint: SFTPEndpoint, log: LogRecorder
    ) -> None:
        sftp_endpoint.mkdir("/made")

        out = await sftp_endpoint.run(
            sftp_endpoint.params("create_folder", path="/made/\x63af\\xe9"), log
        )

        assert out["success"] is True
        assert names_in(sftp_endpoint.disk("/made")) == [b"\x63af\xe9"]


class TestOtherBackslashes:
    """Only \\x with two hex digits from 80 to ff names a byte; any other backslash stays typed."""

    @pytest.mark.parametrize("name", ["\\x41.txt", "a\\b.txt", "\\x7f.txt"])
    async def test_stats_finds_the_name_as_typed(
        self, sftp_endpoint: SFTPEndpoint, log: LogRecorder, name: str
    ) -> None:
        sftp_endpoint.write(f"/drop/{name}", CONTENT)

        out = await sftp_endpoint.run(sftp_endpoint.params("stats", path=f"/drop/{name}"), log)

        assert (out["exists"], out["size"]) == (True, len(CONTENT))

    async def test_upload_reads_its_rows_as_typed(
        self, sftp_endpoint: SFTPEndpoint, log: LogRecorder
    ) -> None:
        artifacts = sftp_endpoint.wave.artifacts
        (artifacts / LATIN1_SHOWN).write_bytes(CONTENT)

        params = sftp_endpoint.params(
            "upload", source=f"artifact://{LATIN1_SHOWN}", destination=f"/in/{LATIN1_SHOWN}"
        )
        out = await sftp_endpoint.run(params, log)

        assert out["success"] is True
        assert sftp_endpoint.tree("/in") == [LATIN1_SHOWN]


class TestUnencodableRows:
    """A server path row holding a character UTF-8 cannot write is refused before sending."""

    async def test_a_path_is_refused_by_its_label(
        self, sftp_endpoint: SFTPEndpoint, log: LogRecorder
    ) -> None:
        assert seed(sftp_endpoint.disk("/drop"), LATIN1) == [LATIN1]
        params = sftp_endpoint.params("delete", path="/drop/caf\udce9.txt")

        with pytest.raises(ValueError, match=exact(unencodable("Path", 10))):
            await sftp_endpoint.run(params, log)

        assert names_in(sftp_endpoint.disk("/drop")) == [LATIN1]

    async def test_a_source_is_refused_by_its_label(
        self, sftp_endpoint: SFTPEndpoint, log: LogRecorder
    ) -> None:
        assert seed(sftp_endpoint.disk("/drop"), LATIN1) == [LATIN1]
        params = sftp_endpoint.params("download", source="/drop/caf\udce9.txt")

        with pytest.raises(ValueError, match=exact(unencodable("Source", 10))):
            await sftp_endpoint.run(params, log)

        assert tree(sftp_endpoint.wave.artifacts) == []

    async def test_a_destination_is_refused_by_its_label(
        self, sftp_endpoint: SFTPEndpoint, log: LogRecorder
    ) -> None:
        (sftp_endpoint.wave.artifacts / "a.txt").write_bytes(CONTENT)
        sftp_endpoint.mkdir("/in")
        params = sftp_endpoint.params(
            "upload", source="artifact://a.txt", destination="/in/caf\udce9.txt"
        )

        with pytest.raises(ValueError, match=exact(unencodable("Destination", 8))):
            await sftp_endpoint.run(params, log)

        assert sftp_endpoint.tree("/in") == []
