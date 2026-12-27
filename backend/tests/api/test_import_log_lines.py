"""The server log line of an import file that does not parse (REQ-6.4.1, REQ-5.2.3.4).

The answer quotes the person's own broken line; the log names only the line number and holds no
text of the file, neither plain nor in Base64. Names and IDs of a request stay in the log.
"""

import base64
import logging
import re
import uuid
from typing import Any

import pytest
import yaml
from fastapi.testclient import TestClient

from wavecore.api.app import app
from wavecore.core.utf8_text import load_yaml

MIDDLEWARE = "wavecore.api.middleware"
PASSWORD = "Sw0rdfish-41"

IMPORTS = {
    "tests": ("/tests/import", "Invalid YAML: ", "Invalid YAML: could not parse file{line}"),
    "tests check": (
        "/tests/import/validate",
        "Invalid YAML: ",
        "Invalid YAML: could not parse file{line}",
    ),
    "blocks": (
        "/blocks/import",
        "Invalid YAML in 'login.yaml': ",
        "Invalid YAML in 'login.yaml': could not parse file{line}",
    ),
}

# Each file breaks on its last line, so every parser position names the same line.
BROKEN = [
    pytest.param(f'name: Login\nvariables:\n  password: "{PASSWORD}', 3, id="missing quote"),
    pytest.param(f"name: Login\npassword: *{PASSWORD}", 2, id="starts with a star"),
    pytest.param(f"name: Login\npassword: !{PASSWORD} x", 2, id="starts with a bang"),
    pytest.param(f"name: Login\nurl: x\n\npassword: {PASSWORD}: y", 4, id="stray colon"),
]


def broken_answer(text: str | bytes) -> str:
    """What the parser says of the file, its own line quoted."""
    with pytest.raises(yaml.YAMLError) as refused:
        load_yaml(text)
    return str(refused.value)


def middleware_lines(records: list[logging.LogRecord]) -> list[str]:
    return [record.getMessage() for record in records if record.name == MIDDLEWARE]


def everything_logged(records: list[logging.LogRecord]) -> str:
    """Every record's text and traceback, each Base64 part also decoded."""
    formatter = logging.Formatter()
    text = "\n".join(formatter.format(record) for record in records)
    decoded = [
        base64.b64decode(part).decode("utf-8", "replace")
        for part in re.findall(r"base64:([A-Za-z0-9+/=]+)", text)
    ]
    return "\n".join([text, *decoded])


def import_file(path: str, content: bytes) -> Any:
    return TestClient(app).post(path, files={"file": ("login.yaml", content, "text/yaml")})


@pytest.mark.parametrize("target", list(IMPORTS))
class TestABrokenImportFile:
    """The Tests and the Blocks import word the log apart from the answer."""

    @pytest.mark.parametrize(("text", "line"), BROKEN)
    def test_the_log_names_the_line_and_quotes_nothing(
        self, target: str, text: str, line: int, wavecore_log: list[logging.LogRecord]
    ) -> None:
        path, answer_start, logged = IMPORTS[target]
        # The Blocks import parses the bytes of the file, which its reason says.
        reason = broken_answer(text.encode() if target == "blocks" else text)

        response = import_file(path, text.encode())

        assert response.status_code == 400
        assert response.json()["error"]["message"] == f"{answer_start}{reason}"
        request_id = response.headers["x-request-id"]
        assert (
            f"WAVE exception for request {request_id}: {logged.format(line=f' (line {line})')}"
            in middleware_lines(wavecore_log)
        )
        assert PASSWORD not in everything_logged(wavecore_log)

    def test_a_file_the_parser_gives_no_line_for(
        self, target: str, wavecore_log: list[logging.LogRecord]
    ) -> None:
        path, answer_start, logged = IMPORTS[target]
        text = f"name: Login\npassword: {PASSWORD}\x07"
        # The Blocks import parses the bytes of the file, which its reason says.
        reason = broken_answer(text.encode() if target == "blocks" else text)

        response = import_file(path, text.encode())

        assert response.json()["error"]["message"] == f"{answer_start}{reason}"
        request_id = response.headers["x-request-id"]
        assert (
            f"WAVE exception for request {request_id}: {logged.format(line='')}"
            in middleware_lines(wavecore_log)
        )
        assert PASSWORD not in everything_logged(wavecore_log)


class TestABrokenJsonFile:
    """JSON's reason names a place and quotes nothing."""

    def test_the_log_holds_no_text_of_the_file(self, wavecore_log: list[logging.LogRecord]) -> None:
        content = f'{{"name": "Login", "password": "{PASSWORD}'.encode()

        response = TestClient(app).post(
            "/tests/import", files={"file": ("login.json", content, "application/json")}
        )

        assert response.status_code == 400
        assert response.json()["error"]["message"].startswith("Invalid JSON: ")
        assert middleware_lines(wavecore_log)
        assert PASSWORD not in everything_logged(wavecore_log)


class TestWhatStaysInTheLog:
    """Names and IDs from a request are written as they are."""

    def test_an_id_that_is_not_found(self, wavecore_log: list[logging.LogRecord]) -> None:
        test_id = str(uuid.uuid4())

        response = TestClient(app).get(f"/tests/{test_id}")

        assert response.status_code == 404
        [line] = [line for line in middleware_lines(wavecore_log) if "exception for" in line]
        assert test_id in line

    def test_a_name_that_is_taken(self, wavecore_log: list[logging.LogRecord]) -> None:
        client = TestClient(app)
        assert client.post("/tests", json={"name": "Nightly login"}).status_code == 201

        response = client.post("/tests", json={"name": "Nightly login"})

        assert response.status_code == 409
        [line] = [line for line in middleware_lines(wavecore_log) if "exception for" in line]
        assert "Nightly login" in line
