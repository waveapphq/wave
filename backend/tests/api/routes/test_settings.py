"""GET and PUT of the log level and the secret masking under /settings.

The backend log level (REQ-3.7.2.6, REQ-4.7.18) and the four reveal flags of the config file
(REQ-3.1.3.17) are read and saved with or without admin mode.
"""

import logging
import os
from collections.abc import Callable, Generator
from pathlib import Path
from typing import Any
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

import wavecore.core.secrets.masking_settings as masking_settings
from tests.api.error_reply_support import assert_error_reply, assert_internal_error
from wavecore.api.config import get_config

_ENDPOINT = "/settings/secret-masking"
_FLAGS = ("run_output", "test_variables", "shared_variables", "credential_inputs")


@pytest.fixture
def _reset_reveal_settings() -> Generator[None, None, None]:
    masking_settings.set_reveal_settings(
        run_output=False,
        test_variables=False,
        shared_variables=False,
        credential_inputs=False,
    )
    yield
    masking_settings.set_reveal_settings(
        run_output=False,
        test_variables=False,
        shared_variables=False,
        credential_inputs=False,
    )


@pytest.fixture
def client() -> Generator[TestClient, None, None]:
    from wavecore.api.app import app

    with TestClient(app) as test_client:
        yield test_client


def _flags(body: dict[str, Any]) -> dict[str, bool]:
    return {name: body[name] for name in _FLAGS}


@pytest.mark.usefixtures("_reset_reveal_settings")
class TestGetSecretMasking:
    def test_get_returns_all_flags_false_by_default(self, client: TestClient) -> None:
        response = client.get(_ENDPOINT)
        assert response.status_code == 200
        body = response.json()
        assert body["run_output"] is False
        assert body["test_variables"] is False
        assert body["shared_variables"] is False
        assert body["credential_inputs"] is False

    def test_get_includes_a_timestamp(self, client: TestClient) -> None:
        response = client.get(_ENDPOINT)
        assert response.status_code == 200
        body = response.json()
        assert isinstance(body["timestamp"], str)
        assert body["timestamp"]

    def test_get_reflects_a_flag_set_out_of_band(self, client: TestClient) -> None:
        masking_settings.set_reveal_settings(run_output=True)
        response = client.get(_ENDPOINT)
        assert response.status_code == 200
        body = response.json()
        assert body["run_output"] is True
        assert body["test_variables"] is False


@pytest.mark.usefixtures("_reset_reveal_settings")
class TestPutSecretMasking:
    def test_put_sets_a_single_flag(self, client: TestClient) -> None:
        response = client.put(_ENDPOINT, json={"run_output": True})
        assert response.status_code == 200
        body = response.json()
        assert body["run_output"] is True
        assert body["test_variables"] is False
        assert body["shared_variables"] is False

    def test_put_partial_preserves_other_flags(self, client: TestClient) -> None:
        response = client.put(_ENDPOINT, json={"test_variables": True})
        assert response.status_code == 200
        response = client.put(_ENDPOINT, json={"shared_variables": True})
        body = response.json()
        assert body["test_variables"] is True
        assert body["shared_variables"] is True
        assert body["run_output"] is False

    def test_put_round_trips_through_get(self, client: TestClient) -> None:
        response = client.put(
            _ENDPOINT,
            json={"run_output": True, "test_variables": True, "shared_variables": True},
        )
        assert response.status_code == 200
        body = client.get(_ENDPOINT).json()
        assert body["run_output"] is True
        assert body["test_variables"] is True
        assert body["shared_variables"] is True

    def test_put_can_turn_a_flag_back_off(self, client: TestClient) -> None:
        response = client.put(_ENDPOINT, json={"shared_variables": True})
        assert response.status_code == 200
        response = client.put(_ENDPOINT, json={"shared_variables": False})
        assert response.json()["shared_variables"] is False

    def test_put_sets_the_credential_inputs_flag(self, client: TestClient) -> None:
        response = client.put(_ENDPOINT, json={"credential_inputs": True})
        assert response.status_code == 200
        body = response.json()
        assert body["credential_inputs"] is True
        assert body["shared_variables"] is False
        assert body["run_output"] is False

    def test_put_returns_a_timestamp(self, client: TestClient) -> None:
        response = client.put(_ENDPOINT, json={"run_output": True})
        assert response.status_code == 200
        body = response.json()
        assert isinstance(body["timestamp"], str)

    def test_put_rejects_non_boolean_flag_with_400(self, client: TestClient) -> None:
        # The app answers a body that breaks its schema with 400, not FastAPI's default 422.
        response = client.put(_ENDPOINT, json={"run_output": "not-a-boolean"})
        assert response.status_code == 400

    def test_put_rejects_non_boolean_container_with_400(self, client: TestClient) -> None:
        response = client.put(_ENDPOINT, json={"shared_variables": [1, 2]})
        assert response.status_code == 400


class TestSecretMaskingStorage:
    """The flags are read from and written to the config file (REQ-3.1.3.17)."""

    def test_get_masks_every_surface_on_an_empty_config_file(self, client: TestClient) -> None:
        response = client.get(_ENDPOINT)

        assert response.status_code == 200
        assert _flags(response.json()) == dict.fromkeys(_FLAGS, False)

    def test_get_reads_the_flags_from_the_config_file(
        self, client: TestClient, load_config: Callable[..., Any]
    ) -> None:
        load_config({"secret_masking": {"shared_variables": True, "credential_inputs": True}})

        response = client.get(_ENDPOINT)

        assert response.status_code == 200
        assert _flags(response.json()) == {
            "run_output": False,
            "test_variables": False,
            "shared_variables": True,
            "credential_inputs": True,
        }

    def test_put_writes_only_the_named_flag(
        self, client: TestClient, config_on_disk: Callable[[], dict[str, Any]]
    ) -> None:
        response = client.put(_ENDPOINT, json={"run_output": True})

        assert response.status_code == 200
        assert _flags(response.json()) == {**dict.fromkeys(_FLAGS, False), "run_output": True}
        assert config_on_disk() == {"secret_masking": {"run_output": True}}

    def test_put_leaves_the_other_three_flags_as_they_are_in_the_file(
        self,
        client: TestClient,
        load_config: Callable[..., Any],
        config_on_disk: Callable[[], dict[str, Any]],
    ) -> None:
        load_config(
            {
                "logging": {"level": "DEBUG"},
                "secret_masking": {
                    "run_output": False,
                    "test_variables": True,
                    "shared_variables": False,
                    "credential_inputs": True,
                },
            }
        )

        response = client.put(_ENDPOINT, json={"run_output": True})

        assert response.status_code == 200
        assert config_on_disk() == {
            "logging": {"level": "DEBUG"},
            "secret_masking": {
                "run_output": True,
                "test_variables": True,
                "shared_variables": False,
                "credential_inputs": True,
            },
        }

    def test_put_writes_a_flag_turned_off(
        self,
        client: TestClient,
        load_config: Callable[..., Any],
        config_on_disk: Callable[[], dict[str, Any]],
    ) -> None:
        load_config({"secret_masking": {"test_variables": True}})

        response = client.put(_ENDPOINT, json={"test_variables": False})

        assert response.status_code == 200
        assert response.json()["test_variables"] is False
        assert config_on_disk() == {"secret_masking": {"test_variables": False}}

    def test_saved_flag_survives_a_restart(
        self, client: TestClient, load_config: Callable[..., Any]
    ) -> None:
        client.put(_ENDPOINT, json={"run_output": True})

        load_config()

        assert get_config().get("secret_masking.run_output") is True
        assert client.get(_ENDPOINT).json()["run_output"] is True

    def test_put_without_a_flag_writes_nothing(
        self, client: TestClient, config_file: Path, load_config: Callable[..., Any]
    ) -> None:
        load_config({"secret_masking": {"test_variables": True}})
        before = config_file.read_bytes()
        modified = config_file.stat().st_mtime_ns

        response = client.put(_ENDPOINT, json={})

        assert response.status_code == 200
        assert response.json()["test_variables"] is True
        assert config_file.read_bytes() == before
        assert config_file.stat().st_mtime_ns == modified

    def test_read_only_config_file_refuses_the_save_and_get_is_unchanged(
        self, client: TestClient, read_only_config: Path
    ) -> None:
        before = read_only_config.read_bytes()

        response = client.put(_ENDPOINT, json={"run_output": True})

        assert response.status_code == 500
        error = response.json()["error"]
        assert error["code"] == "INTERNAL_ERROR"
        assert error["message"] == (
            f"Settings cannot be saved: the config file {read_only_config} is read-only"
        )
        assert read_only_config.read_bytes() == before
        assert _flags(client.get(_ENDPOINT).json()) == dict.fromkeys(_FLAGS, False)
        assert masking_settings.is_run_output_revealed() is False


class TestLogLevelEndpoints:
    """Tests for log level management endpoints (REQ-3.7.2.6)."""

    @pytest.fixture
    def client(self) -> Generator[TestClient, None, None]:
        """Create test client with admin allowed."""
        with patch.dict(os.environ, {"WAVE_ADMIN_ALLOWED": "true"}):
            from wavecore.api.app import app

            with TestClient(app) as client:
                yield client

    def test_get_log_level_returns_current_level(self, client: TestClient) -> None:
        """GET /settings/log-level returns current log level."""
        response = client.get("/settings/log-level")

        assert response.status_code == 200
        data = response.json()
        assert "level" in data
        assert data["level"] in ("DEBUG", "INFO", "WARN", "ERROR", "FATAL")
        assert "timestamp" in data

    def test_set_log_level_to_debug(self, client: TestClient) -> None:
        """PUT /settings/log-level sets level to DEBUG."""
        response = client.put("/settings/log-level", json={"level": "DEBUG"})

        assert response.status_code == 200
        data = response.json()
        assert data["level"] == "DEBUG"
        assert "timestamp" in data

    def test_set_log_level_to_info(self, client: TestClient) -> None:
        """PUT /settings/log-level sets level to INFO."""
        response = client.put("/settings/log-level", json={"level": "INFO"})

        assert response.status_code == 200
        assert response.json()["level"] == "INFO"

    def test_set_log_level_to_warn(self, client: TestClient) -> None:
        """PUT /settings/log-level sets level to WARN."""
        response = client.put("/settings/log-level", json={"level": "WARN"})

        assert response.status_code == 200
        assert response.json()["level"] == "WARN"

    def test_set_log_level_to_error(self, client: TestClient) -> None:
        """PUT /settings/log-level sets level to ERROR."""
        response = client.put("/settings/log-level", json={"level": "ERROR"})

        assert response.status_code == 200
        assert response.json()["level"] == "ERROR"

    def test_set_log_level_to_fatal(self, client: TestClient) -> None:
        """PUT /settings/log-level sets level to FATAL."""
        response = client.put("/settings/log-level", json={"level": "FATAL"})

        assert response.status_code == 200
        assert response.json()["level"] == "FATAL"

    def test_set_log_level_normalizes_lowercase(self, client: TestClient) -> None:
        """PUT /settings/log-level normalizes lowercase input."""
        response = client.put("/settings/log-level", json={"level": "debug"})

        assert response.status_code == 200
        assert response.json()["level"] == "DEBUG"

    def test_set_log_level_rejects_invalid_level(self, client: TestClient) -> None:
        """PUT /settings/log-level returns 400 for invalid level."""
        response = client.put("/settings/log-level", json={"level": "INVALID"})

        assert_error_reply(
            response,
            400,
            "VALIDATION_ERROR",
            "Invalid log level: 'INVALID'. Must be one of: DEBUG, INFO, WARN, ERROR, FATAL",
        )

    def test_an_unexpected_fault_answers_the_generic_500(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        from wavecore.api.services import log_level

        def _fail(*_args: Any, **_kwargs: Any) -> None:
            raise ValueError("internal log level fault")

        monkeypatch.setattr(log_level, "save", _fail)

        response = client.put("/settings/log-level", json={"level": "DEBUG"})

        assert_internal_error(response, "internal log level fault")

    def test_log_level_does_not_require_admin_mode(self, client: TestClient) -> None:
        """Log level endpoints work without admin mode enabled."""
        # Ensure admin is NOT enabled
        from wavecore.api.routes.admin import routes as _admin_routes

        _admin_routes._admin_enabled = False

        response = client.get("/settings/log-level")
        assert response.status_code == 200

        response = client.put("/settings/log-level", json={"level": "INFO"})
        assert response.status_code == 200


@pytest.mark.usefixtures("restore_log_levels")
class TestLogLevelStorage:
    """PUT /settings/log-level writes the config file, then applies the level (REQ-4.7.18)."""

    @pytest.fixture(autouse=True)
    def no_environment_level(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.delenv("WAVE_LOG_LEVEL", raising=False)

    @pytest.fixture
    def client(self) -> TestClient:
        from wavecore.api.app import app

        return TestClient(app)

    @pytest.fixture
    def level_in_force(self, restore_log_levels: None) -> str:
        from wavecore.core.logging.formatter import set_log_level

        return set_log_level("ERROR")

    def test_get_returns_the_level_in_force_and_nothing_about_its_source(
        self, client: TestClient, load_config: Callable[..., Any], level_in_force: str
    ) -> None:
        load_config({"logging": {"level": "DEBUG"}})

        response = client.get("/settings/log-level")

        assert response.status_code == 200
        body = response.json()
        assert set(body) == {"level", "run_level", "timestamp"}
        assert body["level"] == level_in_force
        assert body["timestamp"].endswith("Z")

    @pytest.mark.usefixtures("level_in_force")
    def test_put_writes_the_config_file_and_the_next_get_reads_the_new_level(
        self, client: TestClient, config_on_disk: Callable[[], dict[str, Any]]
    ) -> None:
        response = client.put("/settings/log-level", json={"level": "debug"})

        assert response.status_code == 200
        body = response.json()
        assert set(body) == {"level", "run_level", "timestamp"}
        assert body["level"] == "DEBUG"
        assert config_on_disk() == {"logging": {"level": "DEBUG"}}
        assert logging.getLogger().level == logging.DEBUG
        assert client.get("/settings/log-level").json()["level"] == "DEBUG"

    @pytest.mark.parametrize(
        ("given", "expected"),
        [("warning", "WARN"), ("CRITICAL", "FATAL"), ("Error", "ERROR")],
    )
    def test_put_answers_with_and_writes_the_canonical_name(
        self,
        client: TestClient,
        config_on_disk: Callable[[], dict[str, Any]],
        given: str,
        expected: str,
    ) -> None:
        response = client.put("/settings/log-level", json={"level": given})

        assert response.status_code == 200
        assert response.json()["level"] == expected
        assert config_on_disk()["logging"]["level"] == expected
        assert client.get("/settings/log-level").json()["level"] == expected

    def test_put_changes_only_the_level_in_the_config_file(
        self,
        client: TestClient,
        load_config: Callable[..., Any],
        config_on_disk: Callable[[], dict[str, Any]],
    ) -> None:
        load_config(
            {
                "logging": {"level": "INFO", "output_dest": "stdout"},
                "secret_masking": {"run_output": True},
            }
        )

        response = client.put("/settings/log-level", json={"level": "ERROR"})

        assert response.status_code == 200
        assert config_on_disk() == {
            "logging": {"level": "ERROR", "output_dest": "stdout"},
            "secret_masking": {"run_output": True},
        }

    def test_saved_level_survives_a_restart(
        self, client: TestClient, load_config: Callable[..., Any]
    ) -> None:
        response = client.put("/settings/log-level", json={"level": "DEBUG"})

        assert response.status_code == 200
        assert load_config().logging.level == "DEBUG"

    @pytest.mark.usefixtures("level_in_force")
    def test_put_saves_and_applies_while_the_environment_names_a_level(
        self,
        client: TestClient,
        config_on_disk: Callable[[], dict[str, Any]],
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        monkeypatch.setenv("WAVE_LOG_LEVEL", "ERROR")

        response = client.put("/settings/log-level", json={"level": "DEBUG"})

        assert response.status_code == 200
        assert response.json()["level"] == "DEBUG"
        assert config_on_disk()["logging"]["level"] == "DEBUG"
        assert client.get("/settings/log-level").json()["level"] == "DEBUG"

    def test_invalid_level_keeps_the_exact_400_and_changes_nothing(
        self, client: TestClient, config_file: Path, level_in_force: str
    ) -> None:
        before = config_file.read_bytes()

        response = client.put("/settings/log-level", json={"level": "verbose"})

        assert_error_reply(
            response,
            400,
            "VALIDATION_ERROR",
            "Invalid log level: 'verbose'. Must be one of: DEBUG, INFO, WARN, ERROR, FATAL",
        )
        assert config_file.read_bytes() == before
        assert client.get("/settings/log-level").json()["level"] == level_in_force

    def test_read_only_config_file_refuses_the_save_and_the_level_stays(
        self, client: TestClient, read_only_config: Path, level_in_force: str
    ) -> None:
        from wavecore.api.config import get_config

        before = read_only_config.read_bytes()

        response = client.put("/settings/log-level", json={"level": "DEBUG"})

        assert response.status_code == 500
        error = response.json()["error"]
        assert error["code"] == "INTERNAL_ERROR"
        assert error["message"] == (
            f"Settings cannot be saved: the config file {read_only_config} is read-only"
        )
        assert read_only_config.read_bytes() == before
        assert client.get("/settings/log-level").json()["level"] == level_in_force
        assert logging.getLogger().level == logging.ERROR
        assert get_config().logging.level == "INFO"


INVALID_VERBOSE = "Invalid log level: 'verbose'. Must be one of: DEBUG, INFO, WARN, ERROR, FATAL"


@pytest.mark.usefixtures("restore_log_levels")
class TestRunLogLevelEndpoint:
    """GET and PUT /settings/log-level carry the Run Log Level beside WAVE's own (REQ-4.7.18)."""

    @pytest.fixture(autouse=True)
    def both_levels_at_their_defaults(
        self, monkeypatch: pytest.MonkeyPatch, load_config: Callable[..., Any]
    ) -> None:
        monkeypatch.delenv("WAVE_LOG_LEVEL", raising=False)
        load_config({})

    def test_get_answers_info_when_the_file_names_no_run_level(self, client: TestClient) -> None:
        response = client.get("/settings/log-level")

        assert response.status_code == 200
        assert response.json().get("run_level") == "INFO"

    @pytest.mark.parametrize("run_level", ["DEBUG", "INFO", "WARN", "ERROR", "FATAL"])
    def test_get_answers_the_run_level_of_the_file(
        self, client: TestClient, load_config: Callable[..., Any], run_level: str
    ) -> None:
        load_config({"logging": {"run_level": run_level}})

        assert client.get("/settings/log-level").json().get("run_level") == run_level

    def test_put_of_the_run_level_alone_leaves_the_wave_level(
        self, client: TestClient, config_on_disk: Callable[[], dict[str, Any]]
    ) -> None:
        before = client.get("/settings/log-level").json()["level"]

        response = client.put("/settings/log-level", json={"run_level": "WARN"})

        assert response.status_code == 200, response.text
        assert (response.json()["level"], response.json()["run_level"]) == (before, "WARN")
        assert config_on_disk() == {"logging": {"run_level": "WARN"}}
        assert client.get("/settings/log-level").json()["run_level"] == "WARN"

    def test_put_of_the_wave_level_alone_leaves_the_run_level(
        self, client: TestClient, config_on_disk: Callable[[], dict[str, Any]]
    ) -> None:
        response = client.put("/settings/log-level", json={"level": "ERROR"})

        assert response.status_code == 200
        assert (response.json()["level"], response.json().get("run_level")) == ("ERROR", "INFO")
        assert config_on_disk() == {"logging": {"level": "ERROR"}}

    def test_put_saves_both_levels_in_one_write(
        self,
        client: TestClient,
        config_on_disk: Callable[[], dict[str, Any]],
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        from wavecore.api.config import write_back

        writes: list[dict[str, Any]] = []
        real_write = write_back.write_keys

        def _write(path: Path, changes: dict[str, Any]) -> None:
            writes.append(dict(changes))
            real_write(path, changes)

        monkeypatch.setattr(write_back, "write_keys", _write)

        response = client.put("/settings/log-level", json={"level": "ERROR", "run_level": "DEBUG"})

        assert response.status_code == 200
        assert writes == [{"logging.level": "ERROR", "logging.run_level": "DEBUG"}]
        assert config_on_disk() == {"logging": {"level": "ERROR", "run_level": "DEBUG"}}
        assert response.json()["run_level"] == "DEBUG"

    @pytest.mark.parametrize(
        "body",
        [
            pytest.param({"level": "ERROR", "run_level": "verbose"}, id="run-level"),
            pytest.param({"level": "verbose", "run_level": "ERROR"}, id="wave-level"),
        ],
    )
    def test_an_invalid_level_refuses_the_whole_save(
        self, client: TestClient, config_file: Path, body: dict[str, str]
    ) -> None:
        file_before = config_file.read_bytes()
        before = client.get("/settings/log-level").json()
        assert before.get("run_level") == "INFO"

        response = client.put("/settings/log-level", json=body)

        assert_error_reply(response, 400, "VALIDATION_ERROR", INVALID_VERBOSE)
        assert config_file.read_bytes() == file_before
        after = client.get("/settings/log-level").json()
        assert (after["level"], after["run_level"]) == (before["level"], "INFO")

    def test_a_saved_run_level_survives_a_restart(
        self, client: TestClient, load_config: Callable[..., Any]
    ) -> None:
        response = client.put("/settings/log-level", json={"run_level": "ERROR"})

        assert response.status_code == 200, response.text
        load_config()
        assert client.get("/settings/log-level").json()["run_level"] == "ERROR"
