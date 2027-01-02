"""Every save refuses a Ping whose Minimum replies is above its Count."""

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from tests.api.save_body_support import (
    Json,
    block,
    function_body,
    local_function_block,
    make_test,
    refused_findings,
    start_edge,
    started_app,
)

CODE = "SETTING_ABOVE_MAXIMUM"


def ceiling(count: int, value: int) -> str:
    return (
        "Setting 'min_replies' of block 'ping' must be at most the value of setting "
        f"'count' ({count}), got {value}"
    )


def ping(**extra: int) -> Json:
    values = {
        "host": "127.0.0.1",
        "interval": 0.2,
        "timeout": 10,
        "pass_when": "min_replies",
        **extra,
    }
    return block("zz-ping", "ping", values, label="Reach the loopback", node_type="plugin")


@pytest.fixture
def client() -> Iterator[TestClient]:
    with started_app() as started:
        yield started


class TestPingSaveBounds:
    @pytest.mark.parametrize(
        ("node", "message"),
        [
            pytest.param(ping(count=4, min_replies=5), ceiling(4, 5), id="a Test save"),
            pytest.param(ping(min_replies=5), ceiling(4, 5), id="a Test save with Count unset"),
            pytest.param(
                ping(count=2, min_replies=3), ceiling(2, 3), id="a Test save with Count 2"
            ),
            pytest.param(
                local_function_block(
                    "zz-fn",
                    "Local ping",
                    nodes=[ping(count=4, min_replies=5)],
                    edges=[start_edge("zz-ping")],
                ),
                ceiling(4, 5),
                id="a Local Function body",
            ),
        ],
    )
    def test_a_test_save_is_refused(self, client: TestClient, node: Json, message: str) -> None:
        response = client.post("/tests", json=make_test("zz-ping-refused", [node]))

        assert response.status_code == 422, response.text
        assert [m for c, m in refused_findings(response) if c == CODE] == [message]

    def test_a_library_function_save_is_refused(self, client: TestClient) -> None:
        body = function_body(
            "zz-ping-fn",
            workflow={"nodes": [ping(count=4, min_replies=5)], "edges": [start_edge("zz-ping")]},
        )

        response = client.post("/functions", json=body)

        assert response.status_code == 422, response.text
        assert [m for c, m in refused_findings(response) if c == CODE] == [ceiling(4, 5)]
