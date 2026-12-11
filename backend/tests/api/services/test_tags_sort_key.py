"""Sorting by Tags orders rows the same way on every list that sorts by them."""

from collections.abc import Callable

import pytest

from tests.functions.conftest import make_function_payload
from wavecore.api.services.environments import service as environment_service
from wavecore.api.services.functions import service as function_service
from wavecore.api.services.profiles import service as profile_service
from wavecore.api.services.suites import service as suite_service

# Each name's tag list, and the order an ascending Tags sort gives them.
TAGGED = {"t-empty": [], "t-a": ["a"], "t-b-a": ["b", "A"], "t-c-b": ["c", "B"]}
ASCENDING = ["t-empty", "t-a", "t-b-a", "t-c-b"]


def _environments(direction: str) -> list[str]:
    for name, tags in TAGGED.items():
        environment_service.create_environment(name, tags=tags)
    rows = environment_service.list_environments(
        per_page=100, sort_by="tags", sort_direction=direction
    )["environments"]
    return [row["name"] for row in rows]


def _suites(direction: str) -> list[str]:
    for name, tags in TAGGED.items():
        suite_service.create_suite({"name": name, "tags": tags})
    rows = suite_service.list_suites(per_page=100, sort_by="tags", sort_order=direction)["suites"]
    return [row["name"] for row in rows]


def _functions(direction: str) -> list[str]:
    for name, tags in TAGGED.items():
        function_service.create_function(
            make_function_payload(name=name.replace("-", "_"), tags=tags)
        )
    rows = function_service.list_functions(per_page=100, sort_by="tags", sort_order=direction)
    return [row["name"].replace("_", "-") for row in rows["data"]]


def _profiles(direction: str) -> list[str]:
    for name, tags in TAGGED.items():
        profile_service.create_profile(
            name, "database", config={"host": "localhost", "port": 5432}, tags=tags
        )
    rows = profile_service.list_profiles(per_page=100, sort_by="tags", sort_order=direction)
    return [row["name"] for row in rows["profiles"]]


LISTS: dict[str, Callable[[str], list[str]]] = {
    "environments": _environments,
    "suites": _suites,
    "functions": _functions,
    "profiles": _profiles,
}


@pytest.mark.parametrize("direction", ["asc", "desc"])
@pytest.mark.parametrize("listing", list(LISTS))
def test_a_tags_sort_orders_by_the_sorted_lowercased_tag_list(listing: str, direction: str) -> None:
    names = [name for name in LISTS[listing](direction) if name in TAGGED]

    assert names == (ASCENDING if direction == "asc" else ASCENDING[::-1])
