"""Write a stored Test as given, past the checks of a save."""

from typing import Any

from wavecore.api.services.tests import service as test_service


def store_raw_test(test_id: str, updates: dict[str, Any]) -> None:
    """Put fields straight into a stored Test; a Test that is not stored is an error."""
    test = test_service._load_test(test_id)
    assert test is not None, f"Test {test_id} is not stored"
    test.update(updates)
    test_service._save_test(test)
