"""A bad multipart part fails the HTTP Block before it sends anything (REQ-5.2.7.3)."""

from pathlib import Path
from typing import Any

import pytest


def _multipart(url: str, parts: list[Any]) -> dict[str, Any]:
    return {"method": "POST", "url": url, "body_mode": "multipart", "parts": parts}


BAD_PARTS = [
    pytest.param(
        [{"kind": "text", "name": "", "value": "x"}],
        'Part #0: text parts need "name" and "value"',
        id="text part with an empty name",
    ),
    pytest.param(
        [{"kind": "text", "value": "x"}],
        'Part #0: text parts need "name" and "value"',
        id="text part with no name",
    ),
    pytest.param(
        [{"kind": "file", "name": "report"}],
        'Part #0: file parts need "name" and "source"',
        id="file part with no source",
    ),
    pytest.param(
        [{"kind": "file", "name": "report", "source": ""}],
        'Part #0: file parts need "name" and "source"',
        id="file part with an empty source",
    ),
    pytest.param(
        [{"field": "report", "file": "testdata://part.txt"}],
        'Part #0: kind must be "text" or "file"',
        id="part with no kind",
    ),
    pytest.param(
        [{"kind": "blob", "name": "report", "value": "x"}],
        'Part #0: kind must be "text" or "file"',
        id="part of an unknown kind",
    ),
    pytest.param(["report"], "Part #0: must be an object", id="part that is not an object"),
    pytest.param(
        [{"kind": "text", "name": "a", "value": "x", "extra": "y"}],
        'Part #0: unknown key "extra"',
        id="part with an unknown key",
    ),
    pytest.param(
        [{"kind": "text", "name": 5, "value": "x"}],
        'Part #0: "name" must be a string',
        id="part whose name is not a string",
    ),
    pytest.param(
        [{"kind": "text", "name": "ok", "value": "x"}, {"kind": "text", "name": "", "value": "y"}],
        'Part #1: text parts need "name" and "value"',
        id="second part counted from 0",
    ),
]


class TestPartsCheckedAtRunTime:
    @pytest.mark.asyncio
    @pytest.mark.parametrize(("parts", "message"), BAD_PARTS)
    async def test_a_bad_part_fails_the_block_with_its_message_and_sends_nothing(
        self, http_server: Any, parts: list[Any], message: str
    ) -> None:
        from wavecore.core.execution.plugin_executor import execute_plugin
        from wavecore.plugins.http_client import HTTPClientPlugin

        result = await execute_plugin(
            HTTPClientPlugin(), _multipart(f"{http_server.base_url}/form", parts)
        )

        assert result["status"] == "error"
        assert result["error"] == message
        assert http_server.requests == []

    @pytest.mark.asyncio
    async def test_good_text_and_file_parts_still_send(
        self, http_server: Any, tmp_path: Path
    ) -> None:
        from wavecore.core.execution.plugin_executor import execute_plugin
        from wavecore.plugins.http_client import HTTPClientPlugin

        source = tmp_path / "part.txt"
        source.write_text("file-part-body")
        parts = [
            {"kind": "text", "name": "note", "value": "hello"},
            {"kind": "file", "name": "report", "source": str(source)},
        ]

        result = await execute_plugin(
            HTTPClientPlugin(), _multipart(f"{http_server.base_url}/form", parts)
        )

        assert result["status"] == "success", result["error"]
        body = http_server.requests[0]["body"]
        assert b'name="note"' in body
        assert b"file-part-body" in body
