"""No service cache clear only tests call; no clearing docstring naming a test use (REQ-6.1.6)."""

import importlib
import inspect

import pytest

SERVICES = "wavecore.api.services"


@pytest.mark.parametrize(
    ("module_name", "name"),
    [
        ("tests.service", "_clear_in_memory_cache"),
        ("environments.service", "_clear_in_memory_cache"),
        ("profiles._common", "_clear_in_memory_cache"),
        ("executions._storage", "_clear_in_memory_cache"),
        ("functions.service", "_clear_in_memory_cache"),
        ("log_streaming_service", "_clear_cache"),
        ("config_service", "invalidate_config_cache"),
        ("config_service", "_clear_config_cache"),
        ("storage_paths", "reset_path_cache"),
    ],
)
def test_no_service_holds_a_cache_clear_only_tests_call(module_name: str, name: str) -> None:
    module = importlib.import_module(f"{SERVICES}.{module_name}")

    assert not hasattr(module, name)


TEST_PURPOSES = (
    "test reset",
    "Test utility",
    "Test isolation utility",
    "test conftest",
    "Used primarily for testing",
    "per-test loops in tests",
)


@pytest.mark.parametrize(
    ("module_name", "function_path"),
    [
        (f"{SERVICES}.entity_cache", "DirectoryCache.clear"),
        (f"{SERVICES}.environments.service", "_clear_storage"),
        (f"{SERVICES}.profiles._common", "_clear_storage"),
        (f"{SERVICES}.executions._storage", "_clear_storage"),
        (f"{SERVICES}.reports.jobs", "clear_jobs"),
        ("wavecore.controls.registry", "ControlImplementationRegistry.clear"),
        ("wavecore.controls.registry", "clear_control_registry"),
        ("wavecore.api.app", "_cancel_liveness_tasks"),
    ],
)
def test_no_clearing_docstring_names_a_test_purpose(module_name: str, function_path: str) -> None:
    found = importlib.import_module(module_name)
    for part in function_path.split("."):
        found = getattr(found, part)
    text = " ".join((inspect.getdoc(found) or "").split())
    assert text != ""

    assert [purpose for purpose in TEST_PURPOSES if purpose in text] == []
