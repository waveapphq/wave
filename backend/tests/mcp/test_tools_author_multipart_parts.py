"""Recipe validation, create and amend flag each bad multipart part (REQ-5.2.7.3)."""

from collections.abc import Generator
from pathlib import Path
from typing import Any

import pytest

from tests import cache_support
from tests.core.recipes.conftest import make_recipe

CODE = "INVALID_MULTIPART_PART"
FIX = "Write each part as {kind: text, name, value} or {kind: file, name, source}"


@pytest.fixture(autouse=True)
def _registries(seed_registries: None) -> None:
    """Recipe compilation resolves blocks against the live registries."""


@pytest.fixture(autouse=True)
def _clear_entity_caches(temp_storage_path: Path) -> Generator[None, None, None]:
    cache_support.clear_profile_cache()
    yield
    cache_support.clear_profile_cache()


def author() -> Any:
    from wavecore.mcp.tools import author as author_tools

    return author_tools


def http_multipart(parts: Any) -> dict[str, Any]:
    return {
        "block": "http-client",
        "settings": {
            "url": "http://shop.local/upload",
            "method": "POST",
            "body_mode": "multipart",
            "parts": parts,
        },
    }


def recipe(parts: Any, name: str = "Multipart Parts") -> str:
    return make_recipe(
        [{"block": "log", "settings": {"message": "hi"}}, http_multipart(parts)], name=name
    )


def part_findings(findings: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [finding for finding in findings if finding["code"] == CODE]


def at(n: int, problem: str) -> dict[str, Any]:
    return {
        "step": f"flow[1].settings.parts[{n}]",
        "code": CODE,
        "severity": "error",
        "problem": problem,
        "fix": FIX,
    }


GOOD_PARTS: list[Any] = [
    {"kind": "text", "name": "note", "value": "hello"},
    {"kind": "file", "name": "report", "source": "testdata://part.txt"},
]

BAD_PARTS = [
    pytest.param(
        [{"field": "report", "file": "testdata://part.txt"}],
        [at(0, 'Part #0: kind must be "text" or "file"')],
        id="no kind",
    ),
    pytest.param(
        [{"kind": "blob", "name": "report", "value": "x"}],
        [at(0, 'Part #0: kind must be "text" or "file"')],
        id="unknown kind",
    ),
    pytest.param(
        [{"kind": "text", "value": "x"}],
        [at(0, 'Part #0: text parts need "name" and "value"')],
        id="text part with no name",
    ),
    pytest.param(
        [{"kind": "text", "name": "", "value": "x"}],
        [at(0, 'Part #0: text parts need "name" and "value"')],
        id="text part with an empty name",
    ),
    pytest.param(
        [{"kind": "file", "name": "report"}],
        [at(0, 'Part #0: file parts need "name" and "source"')],
        id="file part with no source",
    ),
    pytest.param(
        [{"kind": "file", "name": "report", "source": ""}],
        [at(0, 'Part #0: file parts need "name" and "source"')],
        id="file part with an empty source",
    ),
    pytest.param(["report"], [at(0, "Part #0: must be an object")], id="not an object"),
    pytest.param(
        [{"kind": "text", "name": "a", "value": "x", "extra": "y"}],
        [at(0, 'Part #0: unknown key "extra"')],
        id="unknown key",
    ),
    pytest.param(
        [{"kind": "text", "name": 5, "value": "x"}],
        [at(0, 'Part #0: "name" must be a string')],
        id="name not a string",
    ),
    pytest.param(
        [{"kind": "text", "name": "a", "value": 5}],
        [at(0, 'Part #0: "value" must be a quoted string or a {{ expression }}')],
        id="value not a string",
    ),
    pytest.param(
        [
            {"kind": "text", "name": "ok", "value": "x"},
            {"kind": "text", "name": "", "value": "y"},
            {"kind": "file", "name": "report"},
        ],
        [
            at(1, 'Part #1: text parts need "name" and "value"'),
            at(2, 'Part #2: file parts need "name" and "source"'),
        ],
        id="one finding per bad part counted from 0",
    ),
]


class TestValidateRecipeFlagsBadParts:
    def test_good_parts_give_no_part_finding(self) -> None:
        result = author().validate_recipe(recipe(GOOD_PARTS))

        assert part_findings(result["findings"]) == []

    @pytest.mark.parametrize(("parts", "expected"), BAD_PARTS)
    def test_each_bad_part_is_an_error_finding(
        self, parts: list[Any], expected: list[dict[str, Any]]
    ) -> None:
        result = author().validate_recipe(recipe(parts))

        assert part_findings(result["findings"]) == expected
        assert result["valid"] is False

    def test_parts_that_are_not_a_list_give_the_type_finding_and_no_part_finding(self) -> None:
        result = author().validate_recipe(recipe("report"))

        assert part_findings(result["findings"]) == []
        assert [
            (finding["code"], finding["step"], finding["problem"])
            for finding in result["findings"]
            if finding["step"].startswith("flow[1].settings.parts")
        ] == [
            (
                "INVALID_SETTING_TYPE",
                "flow[1].settings.parts",
                "Setting 'parts' of block 'http-client' expects array, got string",
            )
        ]
        assert result["valid"] is False


class TestCreateAndAmendRefuseBadParts:
    def test_create_test_from_recipe_refuses_a_bad_part(self) -> None:
        result = author().create_test_from_recipe(
            recipe([{"kind": "text", "name": "", "value": "x"}], name="Multipart Create")
        )

        assert result["created"] is False
        assert part_findings(result["findings"]) == [
            at(0, 'Part #0: text parts need "name" and "value"')
        ]

    def test_amend_test_from_recipe_refuses_a_bad_part(self) -> None:
        created = author().create_test_from_recipe(recipe(GOOD_PARTS, name="Multipart Amend"))
        assert created["created"] is True, created

        result = author().amend_test_from_recipe(
            created["test_id"],
            recipe([{"kind": "file", "name": "report"}], name="Multipart Amend"),
        )

        assert result["amended"] is False
        assert part_findings(result["findings"]) == [
            at(0, 'Part #0: file parts need "name" and "source"')
        ]
