"""GET and PUT /settings/workbench-defaults: the config file's workbench section (REQ-4.7.17)."""

from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from wavecore.api.config import write_back

_ENDPOINT = "/settings/workbench-defaults"
_RUNTIME = {"reset_state_on_run": False, "pause_on_errors": False, "pause_on_first_block": False}
_CONSOLE = {
    "timestamps": True,
    "level": True,
    "source": True,
    "system_logs": True,
    "text_size": 12,
}


@pytest.fixture
def client() -> TestClient:
    from wavecore.api.app import app

    return TestClient(app)


def _options(response: Any) -> tuple[dict[str, Any], dict[str, Any]]:
    assert response.status_code == 200, response.text
    body = response.json()
    assert set(body) == {"runtime_options", "console", "timestamp"}
    assert body["timestamp"].endswith("Z")
    return body["runtime_options"], body["console"]


class TestGetWorkbenchDefaults:
    def test_a_file_without_the_section_answers_every_default(self, client: TestClient) -> None:
        assert _options(client.get(_ENDPOINT)) == (_RUNTIME, _CONSOLE)

    def test_values_of_the_file_are_answered_over_the_defaults(
        self, client: TestClient, load_config: Callable[..., Any]
    ) -> None:
        load_config(
            {
                "workbench": {
                    "runtime_options": {"pause_on_errors": True},
                    "console": {"source": False, "text_size": 16},
                }
            }
        )

        assert _options(client.get(_ENDPOINT)) == (
            {**_RUNTIME, "pause_on_errors": True},
            {**_CONSOLE, "source": False, "text_size": 16},
        )


class TestPutWorkbenchDefaults:
    def test_one_field_is_saved_and_both_objects_are_answered_whole(
        self, client: TestClient, config_on_disk: Callable[[], dict[str, Any]]
    ) -> None:
        response = client.put(_ENDPOINT, json={"runtime_options": {"reset_state_on_run": True}})

        assert _options(response) == ({**_RUNTIME, "reset_state_on_run": True}, _CONSOLE)
        assert config_on_disk() == {"workbench": {"runtime_options": {"reset_state_on_run": True}}}
        assert _options(client.get(_ENDPOINT))[0]["reset_state_on_run"] is True

    def test_both_objects_are_saved_in_one_write(
        self,
        client: TestClient,
        config_on_disk: Callable[[], dict[str, Any]],
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        writes: list[dict[str, Any]] = []
        real_write = write_back.write_keys

        def _write(path: Path, changes: dict[str, Any]) -> None:
            writes.append(dict(changes))
            real_write(path, changes)

        monkeypatch.setattr(write_back, "write_keys", _write)

        response = client.put(
            _ENDPOINT,
            json={
                "runtime_options": {**_RUNTIME, "pause_on_first_block": True},
                "console": {**_CONSOLE, "system_logs": False, "text_size": 18},
            },
        )

        assert _options(response) == (
            {**_RUNTIME, "pause_on_first_block": True},
            {**_CONSOLE, "system_logs": False, "text_size": 18},
        )
        assert len(writes) == 1
        saved = config_on_disk()["workbench"]
        assert saved["runtime_options"]["pause_on_first_block"] is True
        assert (saved["console"]["system_logs"], saved["console"]["text_size"]) == (False, 18)

    def test_values_already_in_force_leave_the_file_as_it_was(
        self, client: TestClient, config_file: Path
    ) -> None:
        before = config_file.read_bytes()

        response = client.put(_ENDPOINT, json={"runtime_options": _RUNTIME, "console": _CONSOLE})

        assert _options(response) == (_RUNTIME, _CONSOLE)
        assert config_file.read_bytes() == before

    def test_saved_defaults_survive_a_restart(
        self, client: TestClient, load_config: Callable[..., Any]
    ) -> None:
        response = client.put(_ENDPOINT, json={"console": {"text_size": 10}})

        assert response.status_code == 200, response.text
        load_config()
        assert _options(client.get(_ENDPOINT))[1] == {**_CONSOLE, "text_size": 10}

    @pytest.mark.parametrize(
        "body",
        [
            pytest.param({"runtime_options": {"pause_on_errors": "maybe"}}, id="text-for-a-switch"),
            pytest.param({"console": {"timestamps": [1]}}, id="list-for-a-switch"),
            pytest.param({"console": {"text_size": "large"}}, id="text-for-the-size"),
            pytest.param({"console": {"text_size": 12.5}}, id="fraction-for-the-size"),
            pytest.param({"console": {"text_size": 9}}, id="size-too-small"),
            pytest.param({"console": {"text_size": 19}}, id="size-too-big"),
            pytest.param(
                {"runtime_options": {"pause_on_errors": True}, "console": {"text_size": 19}},
                id="one-wrong-field-of-two",
            ),
        ],
    )
    def test_a_wrong_value_is_refused_and_nothing_is_saved(
        self, client: TestClient, config_file: Path, body: dict[str, Any]
    ) -> None:
        before = config_file.read_bytes()

        response = client.put(_ENDPOINT, json=body)

        assert response.status_code == 400, response.text
        assert config_file.read_bytes() == before
        assert _options(client.get(_ENDPOINT)) == (_RUNTIME, _CONSOLE)

    def test_a_read_only_config_file_refuses_the_save_by_name(
        self, client: TestClient, read_only_config: Path
    ) -> None:
        response = client.put(_ENDPOINT, json={"console": {"text_size": 14}})

        assert response.status_code == 500, response.text
        assert response.json()["error"]["message"] == (
            f"Settings cannot be saved: the config file {read_only_config} is read-only"
        )
        assert _options(client.get(_ENDPOINT))[1] == _CONSOLE
