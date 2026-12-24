"""GET /workbench/session/logs: the open canvas's lines, their counts and filters (REQ-3.4.2.7)."""

from collections.abc import Callable, Iterator
from typing import Any

import pytest

from tests.api.open_canvas_support import Canvas, fails, quiet, say
from tests.api.save_body_support import Json, started_app
from wavecore.api.services import log_streaming_service

LEVELS = ["DEBUG", "INFO", "WARN", "ERROR", "FATAL"]
ERRORS = {"ERROR", "FATAL"}
FIELDS = ("id", "timestamp", "level", "message", "source", "blockId")


@pytest.fixture
def canvas(load_config: Callable[..., Any]) -> Iterator[Canvas]:
    load_config({"logging": {"run_level": "DEBUG"}})
    log_streaming_service._session_logs.clear()
    with started_app() as client:
        yield Canvas(client)
    log_streaming_service._session_logs.clear()


@pytest.fixture
def written(canvas: Canvas) -> list[Json]:
    """Every line of a run that writes at each level, as the server holds them."""
    blocks = [say(level.lower(), f"a {level} line", level) for level in LEVELS]
    session_id = canvas.run(canvas.test(*blocks))
    lines = list(log_streaming_service.get_logs(session_id))
    assert {line["level"] for line in lines} == set(LEVELS)
    assert "SYSTEM" in {line["source"] for line in lines}
    return lines


def _shown(lines: list[Json]) -> list[Json]:
    return [{name: line[name] for name in FIELDS} for line in lines]


def _from(level: str, lines: list[Json]) -> list[Json]:
    return [line for line in lines if LEVELS.index(line["level"]) >= LEVELS.index(level)]


class TestLinesAndCounts:
    def test_an_unfiltered_read_gives_every_line_in_order(
        self, canvas: Canvas, written: list[Json]
    ) -> None:
        answer = canvas.read(limit=500)

        assert _shown(answer["lines"]) == _shown(written)
        assert answer["all"] == answer["visible"] == len(written)
        assert answer["errors"] == 2
        assert answer["lowest_level"] == "DEBUG"

    def test_with_no_open_canvas_there_are_no_lines(self, canvas: Canvas) -> None:
        answer = canvas.read()

        assert answer["lines"] == []
        assert (answer["all"], answer["visible"], answer["errors"]) == (0, 0, 0)

    @pytest.mark.parametrize("level", LEVELS)
    def test_a_level_keeps_its_own_lines_and_those_above(
        self, canvas: Canvas, written: list[Json], level: str
    ) -> None:
        answer = canvas.read(level=level, limit=500)

        kept = _from(level, written)
        assert _shown(answer["lines"]) == _shown(kept)
        assert (answer["all"], answer["visible"], answer["errors"]) == (len(written), len(kept), 2)
        assert answer["lowest_level"] == "DEBUG"

    def test_without_system_logs_their_lines_go(self, canvas: Canvas, written: list[Json]) -> None:
        answer = canvas.read(system_logs=False, limit=500)

        kept = [line for line in written if line["source"] != "SYSTEM"]
        assert _shown(answer["lines"]) == _shown(kept)
        assert (answer["all"], answer["visible"]) == (len(written), len(kept))

    @pytest.mark.parametrize(
        "other",
        [
            pytest.param({}, id="alone"),
            pytest.param({"level": "FATAL"}, id="with-fatal-shown"),
            pytest.param({"system_logs": False}, id="with-system-logs-off"),
        ],
    )
    def test_errors_only_shows_every_error_whatever_else_is_set(
        self, canvas: Canvas, other: Json
    ) -> None:
        session_id = canvas.run(canvas.test(say("one", "bad", "ERROR"), fails()))
        written = log_streaming_service.get_logs(session_id)
        kept = [line for line in written if line["level"] in ERRORS]
        assert {line["source"] for line in kept} == {"Log : one", "SYSTEM"}

        answer = canvas.read(errors_only=True, limit=500, **other)

        assert _shown(answer["lines"]) == _shown(kept)
        assert answer["visible"] == answer["errors"] == len(kept)
        assert answer["all"] == len(written)


class TestLowestLevel:
    """The lowest level any line was written at, whatever the filter."""

    def test_a_run_at_info_answers_info(self, canvas: Canvas) -> None:
        canvas.run(canvas.test(say("one", "hello"), quiet()), log_level="INFO")

        assert canvas.read(level="ERROR")["lowest_level"] == "INFO"

    def test_debug_lines_of_an_earlier_run_still_count(self, canvas: Canvas) -> None:
        test_id = canvas.test(say("one", "hello"), quiet())
        canvas.run(test_id, log_level="DEBUG")
        canvas.run(test_id, log_level="INFO")

        assert canvas.read()["lowest_level"] == "DEBUG"


class TestPages:
    def test_the_pages_joined_are_every_visible_line_once(
        self, canvas: Canvas, written: list[Json]
    ) -> None:
        kept = _from("INFO", written)
        pages = [
            canvas.read(level="INFO", offset=offset, limit=2) for offset in range(0, len(kept), 2)
        ]

        joined = [line for page in pages for line in page["lines"]]
        assert _shown(joined) == _shown(kept)
        assert {page["visible"] for page in pages} == {len(kept)}

    def test_a_page_past_the_last_line_is_empty(self, canvas: Canvas, written: list[Json]) -> None:
        answer = canvas.read(offset=len(written), limit=10)

        assert answer["lines"] == []
        assert answer["all"] == len(written)

    def test_the_filter_comes_before_the_page_is_cut(
        self, canvas: Canvas, written: list[Json]
    ) -> None:
        assert written[0]["level"] != "ERROR"

        answer = canvas.read(level="ERROR", offset=0, limit=1)

        assert [line["message"] for line in answer["lines"]] == ["a ERROR line"]

    def test_the_pages_reach_over_every_run(self, canvas: Canvas) -> None:
        test_id = canvas.test(say("one", "hello"))
        canvas.run(test_id)
        canvas.run(test_id)
        assert canvas.read(system_logs=False, level="INFO")["visible"] == 2

        second = canvas.read(system_logs=False, level="INFO", offset=1, limit=1)

        assert [line["message"] for line in second["lines"]] == ["hello"]

    @pytest.mark.parametrize(
        "query",
        [
            pytest.param({"limit": 501}, id="limit-past-500"),
            pytest.param({"level": "TRACE"}, id="unknown-level"),
        ],
    )
    def test_a_wrong_query_answers_400(self, canvas: Canvas, query: Json) -> None:
        response = canvas.client.get("/workbench/session/logs", params=query)

        assert response.status_code == 400, response.text


class TestAfterClearConsole:
    """`from` is the place Clear console left; what stood before it is gone for good."""

    def test_nothing_before_the_place_is_read_or_counted(
        self, canvas: Canvas, written: list[Json]
    ) -> None:
        place = canvas.read()["all"]
        assert place == len(written)

        answer = canvas.read(**{"from": place})

        assert answer["lines"] == []
        assert (answer["all"], answer["visible"], answer["errors"]) == (0, 0, 0)

    def test_the_lines_of_the_next_run_are(self, canvas: Canvas) -> None:
        test_id = canvas.test(say("one", "bad", "ERROR"))
        canvas.run(test_id)
        place = canvas.read()["all"]
        last = canvas.run(test_id)

        answer = canvas.read(**{"from": place, "limit": 500})

        assert _shown(answer["lines"]) == _shown(log_streaming_service.get_logs(last))
        assert answer["errors"] == 1
