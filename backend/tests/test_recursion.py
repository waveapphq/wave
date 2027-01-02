"""No function of wavecore calls itself, alone or in a circle, but those listed here."""

from pathlib import Path

import pytest

import wavecore
from tests.recursion_finder import recursion_in

_PACKAGE_ROOT = Path(str(wavecore.__file__)).parent
_OWNERSHIP = "wavecore.api.services.workbench.ownership"
_VERSIONS = "wavecore.core.dependencies.dependencies.VersionResolver"

# Each entry with the reason its depth never follows a person's data.
ALLOWED: dict[frozenset[str], str] = {
    frozenset(
        f"{_OWNERSHIP}.{name}"
        for name in ("_grant_to_pending", "_hand_off_or_free", "_settle_away", "get_holder")
    ): "the deadline is cleared before the next call, so the circle turns once",
    frozenset(
        f"{_VERSIONS}.{name}" for name in ("_filter_by_constraint", "_filter_compound_constraint")
    ): "a part of a compound constraint never holds a space, so it is never compound",
    frozenset({"wavecore.core.expressions.validator.NameCollector._add_target_to_scope"}): (
        "the Python parser refuses deeply nested targets"
    ),
    frozenset({"wavecore.mcp.tools.run._register_release_on_terminal._on_terminal"}): (
        "it only takes itself off the callback list"
    ),
    frozenset({"wavecore.plugins._ssh_session._release_channel"}): (
        "it only hands itself on as the callback"
    ),
}


@pytest.fixture(scope="module")
def found() -> set[frozenset[str]]:
    return recursion_in(_PACKAGE_ROOT)


def _package(root: Path, **modules: str) -> Path:
    package = root / "sample"
    package.mkdir()
    (package / "__init__.py").write_text("", encoding="utf-8")
    for name, source in modules.items():
        (package / f"{name}.py").write_text(source, encoding="utf-8")
    return package


class TestWavecore:
    def test_every_recursion_is_on_the_list(self, found: set[frozenset[str]]) -> None:
        assert sorted(sorted(circle) for circle in found - ALLOWED.keys()) == []

    def test_every_entry_of_the_list_is_still_there(self, found: set[frozenset[str]]) -> None:
        assert sorted(sorted(circle) for circle in ALLOWED.keys() - found) == []


FOUND = [
    pytest.param(
        {"a": "def walk(value):\n    return [walk(item) for item in value]\n"},
        {"sample.a.walk"},
        id="a-function",
    ),
    pytest.param(
        {"a": "def walk(value):\n    return list(map(walk, value))\n"},
        {"sample.a.walk"},
        id="a-function-handed-on",
    ),
    pytest.param(
        {"a": "class Tree:\n    def walk(self):\n        return self.walk()\n"},
        {"sample.a.Tree.walk"},
        id="a-method",
    ),
    pytest.param(
        {"a": "def outer():\n    def inner():\n        inner()\n    inner()\n"},
        {"sample.a.outer.inner"},
        id="a-function-inside-another",
    ),
    pytest.param(
        {
            "a": "from sample.b import back\n\ndef there():\n    back()\n",
            "b": "def back():\n    from sample.a import there as again\n    again()\n",
        },
        {"sample.a.there", "sample.b.back"},
        id="a-circle-over-two-files",
    ),
    pytest.param(
        {
            "a": (
                "class Base:\n    def visit(self):\n        self.part()\n\n"
                "class Tree(Base):\n    def part(self):\n        self.visit()\n\n"
                "    def visit(self):\n        self.part()\n"
            )
        },
        {"sample.a.Tree.part", "sample.a.Tree.visit"},
        id="a-circle-of-methods",
    ),
]
NOT_FOUND = [
    pytest.param("def one():\n    two()\n\ndef two():\n    pass\n", id="a-plain-call"),
    pytest.param("def close(close):\n    close()\n", id="a-parameter-of-the-same-name"),
    pytest.param(
        "class File:\n    def close(self):\n        self.handle.close()\n",
        id="a-method-of-another-object",
    ),
]


class TestTheFinder:
    @pytest.mark.parametrize(("modules", "circle"), FOUND)
    def test_it_finds(self, tmp_path: Path, modules: dict[str, str], circle: set[str]) -> None:
        assert recursion_in(_package(tmp_path, **modules)) == {frozenset(circle)}

    @pytest.mark.parametrize("source", NOT_FOUND)
    def test_it_leaves_out(self, tmp_path: Path, source: str) -> None:
        assert recursion_in(_package(tmp_path, a=source)) == set()
