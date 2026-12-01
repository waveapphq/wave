"""Clearing of the caches the API services keep in memory, with nothing on disk touched."""


def clear_test_cache() -> None:
    """The next read of a Test comes from disk."""
    from wavecore.api.services.tests import service

    service._test_directory.clear()


def clear_environment_cache() -> None:
    """The next read of an environment comes from disk."""
    from wavecore.api.services.environments import service

    service._environment_directory.clear()
    service._cache_loaded = False


def clear_profile_cache() -> None:
    """The next read of a profile comes from disk."""
    from wavecore.api.services.profiles import _common

    _common._profile_directory.clear()
    _common._cache_loaded = False


def clear_execution_cache() -> None:
    """The next read of an execution comes from disk."""
    from wavecore.api.services.executions import _storage

    _storage._execution_reader.clear()
    _storage._runtime_state.clear()
    _storage._composition_cache.clear()
    _storage._log_seq.clear()
    _storage._execution_variables.clear()
    _storage._cache_loaded = False


def clear_path_cache() -> None:
    """The next path is worked out again from the config and the environment."""
    from wavecore.api.services import storage_paths

    storage_paths._base_path_cache = None
    storage_paths._artifacts_path_cache = None


def clear_config_cache() -> None:
    """The next read of the configuration loads it again."""
    from wavecore.api.services import config_service

    config_service._config_cache = None
