"""Organize tools check expression variables and warn on a secret read (REQ-5.2.4.7)."""

import uuid
from collections.abc import Callable, Generator
from pathlib import Path
from typing import Any

import pytest

from tests import cache_support

BAD = {"type": "integer", "value": "a +", "isExpression": True}
GOOD = {"type": "integer", "value": "1 + 1", "isExpression": True}
SECRET = {"type": "string", "value": "hunter2", "secret": True}
READS_SECRET = {"type": "string", "value": "pw + '!'", "isExpression": True}

INVALID = {
    "step": "variables.bad",
    "code": "INVALID_EXPRESSION",
    "severity": "error",
    "problem": "Expression is not valid: Invalid Python syntax: invalid syntax",
}
DERIVED = {
    "step": "variables.reads_pw",
    "code": "SECRET_DERIVED_VALUE",
    "severity": "warning",
    "problem": "Expression for 'reads_pw' reads secret 'pw'; a derived value is not masked",
    "fix": "Mark 'reads_pw' secret: true, or avoid logging it",
}


@pytest.fixture(autouse=True)
def _registries(seed_registries: None) -> None:
    """The organize tools resolve members against the live registries."""


@pytest.fixture(autouse=True)
def _clean_entities(temp_storage_path: Path) -> Generator[None, None, None]:
    from wavecore.api.services import variable_service
    from wavecore.api.services.suites import _storage as suite_storage

    def _clear() -> None:
        suite_storage._clear_storage()
        cache_support.clear_profile_cache()
        variable_service._variable_storage.clear()
        variable_service._system_cache_loaded = False

    _clear()
    yield
    _clear()


def _unique(name: str) -> str:
    return f"{name} {uuid.uuid4().hex[:6]}"


def organize() -> Any:
    from wavecore.mcp.tools import organize as organize_tools

    return organize_tools


def discover() -> Any:
    from wavecore.mcp.tools import discover as discover_tools

    return discover_tools


def _suite_id(variables: dict[str, Any] | None = None) -> str:
    result = organize().create_suite(_unique("Expr Suite Base"), variables=variables)
    assert result["created"] is True, result
    return str(result["suite_id"])


def _regression_id(variables: dict[str, Any] | None = None) -> str:
    result = organize().create_regression(_unique("Expr Regression Base"), variables=variables)
    assert result["created"] is True, result
    return str(result["regression_id"])


def _system_names() -> set[str]:
    from wavecore.api.services import variable_service

    return set(variable_service.get_system_variables()["variables"])


def _suite_variables(suite_id: str) -> dict[str, Any]:
    from wavecore.api.services.suites import service as suite_service

    suite = suite_service.get_suite(suite_id)
    assert suite is not None
    return dict(suite["variables"])


def _regression_variables(regression_id: str) -> dict[str, Any]:
    from wavecore.api.services.regressions import service as regression_service

    regression = regression_service.get_regression(regression_id)
    assert regression is not None
    return dict(regression["variables"])


Write = Callable[[dict[str, Any]], dict[str, Any]]


def _update_variables(variables: dict[str, Any]) -> dict[str, Any]:
    result: dict[str, Any] = organize().update_variables(scope="system", set=variables)
    return result


def _create_suite(variables: dict[str, Any]) -> dict[str, Any]:
    result: dict[str, Any] = organize().create_suite(_unique("Expr Suite New"), variables=variables)
    return result


def _update_suite(variables: dict[str, Any]) -> dict[str, Any]:
    result: dict[str, Any] = organize().update_suite(_suite_id(), set_variables=variables)
    return result


def _create_regression(variables: dict[str, Any]) -> dict[str, Any]:
    result: dict[str, Any] = organize().create_regression(
        _unique("Expr Regression New"), variables=variables
    )
    return result


def _update_regression(variables: dict[str, Any]) -> dict[str, Any]:
    result: dict[str, Any] = organize().update_regression(_regression_id(), set_variables=variables)
    return result


WRITES = [
    pytest.param(_update_variables, "updated", id="update_variables"),
    pytest.param(_create_suite, "created", id="create_suite"),
    pytest.param(_update_suite, "updated", id="update_suite"),
    pytest.param(_create_regression, "created", id="create_regression"),
    pytest.param(_update_regression, "updated", id="update_regression"),
]


class TestOrganizeWritesRefuseAMalformedExpression:
    @pytest.mark.parametrize(("write", "flag"), WRITES)
    def test_the_write_is_refused_with_an_invalid_expression_finding(
        self, write: Write, flag: str
    ) -> None:
        assert write({"good": GOOD})[flag] is True

        result = write({"bad": BAD})

        assert result[flag] is False
        assert [
            {key: finding[key] for key in ("step", "code", "severity", "problem")}
            for finding in result["findings"]
        ] == [INVALID]

    def test_a_refused_update_variables_saves_nothing(self) -> None:
        result = organize().update_variables(
            scope="system", set={"bad": BAD, "fine": {"type": "integer", "value": 1}}
        )

        assert result["updated"] is False
        assert _system_names().isdisjoint({"bad", "fine"})

    def test_a_refused_update_suite_keeps_the_stored_variables(self) -> None:
        suite_id = _suite_id({"kept": {"type": "integer", "value": 1}})

        result = organize().update_suite(suite_id, set_variables={"bad": BAD})

        assert result["updated"] is False
        assert set(_suite_variables(suite_id)) == {"kept"}

    def test_a_refused_update_regression_keeps_the_stored_variables(self) -> None:
        regression_id = _regression_id({"kept": {"type": "integer", "value": 1}})

        result = organize().update_regression(regression_id, set_variables={"bad": BAD})

        assert result["updated"] is False
        assert set(_regression_variables(regression_id)) == {"kept"}


class TestOrganizeWritesWarnOnASecretRead:
    @pytest.mark.parametrize(("write", "flag"), WRITES)
    def test_the_write_saves_and_returns_the_secret_derived_warning(
        self, write: Write, flag: str
    ) -> None:
        result = write({"pw": SECRET, "reads_pw": READS_SECRET})

        assert result[flag] is True, result
        assert result["action_items"] == [DERIVED]

    def test_an_expression_marked_secret_gets_no_warning(self) -> None:
        result = organize().update_variables(
            scope="system", set={"pw": SECRET, "reads_pw": {**READS_SECRET, "secret": True}}
        )

        assert result["updated"] is True
        assert result["action_items"] == []

    def test_an_expression_that_reads_no_secret_gets_no_warning(self) -> None:
        result = organize().create_suite(_unique("Expr Suite Plain"), variables={"good": GOOD})

        assert result["created"] is True
        assert result["action_items"] == []


class TestOrganizeReadsMarkASecretRead:
    def test_list_variables_marks_the_expression(self) -> None:
        organize().update_variables(scope="system", set={"pw": SECRET, "reads_pw": READS_SECRET})

        rows = {row["name"]: row for row in discover().list_variables("system")}

        assert rows["reads_pw"]["contains_secret"] is True
        assert rows["reads_pw"].get("secret") is not True
        assert rows["pw"].get("contains_secret") is not True

    def test_get_suite_marks_the_expression(self) -> None:
        suite_id = _suite_id({"pw": SECRET, "reads_pw": READS_SECRET, "good": GOOD})

        variables = discover().get_suite(suite_id)["variables"]

        assert variables["reads_pw"]["contains_secret"] is True
        assert variables["reads_pw"].get("secret") is not True
        assert variables["good"].get("contains_secret") is not True

    def test_get_regression_marks_the_expression(self) -> None:
        regression_id = _regression_id({"pw": SECRET, "reads_pw": READS_SECRET, "good": GOOD})

        variables = discover().get_regression(regression_id)["variables"]

        assert variables["reads_pw"]["contains_secret"] is True
        assert variables["reads_pw"].get("secret") is not True
        assert variables["good"].get("contains_secret") is not True
