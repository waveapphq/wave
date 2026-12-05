"""Unit tests for health module utility functions.

This module tests internal utility functions in the health module to ensure
100% code coverage, including resource checking.
"""

from unittest.mock import MagicMock, patch

import pytest

from wavecore.api.routes import health


class TestHealthUtilities:
    """Test suite for health utility functions."""

    @pytest.mark.asyncio
    async def test_check_resource_health_degraded_disk(self) -> None:
        """Test check_resource_health returns degraded when disk >85%."""
        with patch("psutil.disk_usage") as mock_disk:
            with patch("psutil.virtual_memory") as mock_mem:
                # Mock high disk usage (86%)
                mock_disk.return_value = MagicMock(percent=86.0)
                mock_mem.return_value = MagicMock(percent=50.0)

                result = health.check_resource_health()

                assert result == "degraded"

    @pytest.mark.asyncio
    async def test_check_resource_health_degraded_memory(self) -> None:
        """Test check_resource_health returns degraded when memory >85%."""
        with patch("psutil.disk_usage") as mock_disk:
            with patch("psutil.virtual_memory") as mock_mem:
                # Mock high memory usage (90%)
                mock_disk.return_value = MagicMock(percent=50.0)
                mock_mem.return_value = MagicMock(percent=90.0)

                result = health.check_resource_health()

                assert result == "degraded"

    @pytest.mark.asyncio
    async def test_check_resource_health_unhealthy_disk(self) -> None:
        """Test check_resource_health returns unhealthy when disk >95%."""
        with patch("psutil.disk_usage") as mock_disk:
            with patch("psutil.virtual_memory") as mock_mem:
                # Mock very high disk usage (96%)
                mock_disk.return_value = MagicMock(percent=96.0)
                mock_mem.return_value = MagicMock(percent=50.0)

                result = health.check_resource_health()

                assert result == "unhealthy"

    @pytest.mark.asyncio
    async def test_check_resource_health_unhealthy_memory(self) -> None:
        """Test check_resource_health returns unhealthy when memory >95%."""
        with patch("psutil.disk_usage") as mock_disk:
            with patch("psutil.virtual_memory") as mock_mem:
                # Mock very high memory usage (97%)
                mock_disk.return_value = MagicMock(percent=50.0)
                mock_mem.return_value = MagicMock(percent=97.0)

                result = health.check_resource_health()

                assert result == "unhealthy"

    def test_aggregate_health_status_unhealthy_when_not_initialized(self) -> None:
        """Test aggregate_health_status returns unhealthy when not initialized."""
        with patch("wavecore.api.routes.health.is_initialized", return_value=False):
            with patch("wavecore.api.routes.health.has_critical_errors", return_value=False):
                with patch("wavecore.api.routes.health.is_shutting_down", return_value=False):
                    components = {
                        "storage": "healthy",
                        "database": "healthy",
                        "execution_engine": "healthy",
                    }
                    result = health.aggregate_health_status(components)

                    assert result == "unhealthy"

    def test_aggregate_health_status_unhealthy_when_shutting_down(self) -> None:
        """Test aggregate_health_status returns unhealthy when shutting down."""
        with patch("wavecore.api.routes.health.is_initialized", return_value=True):
            with patch("wavecore.api.routes.health.has_critical_errors", return_value=False):
                with patch("wavecore.api.routes.health.is_shutting_down", return_value=True):
                    components = {
                        "storage": "healthy",
                        "database": "healthy",
                        "execution_engine": "healthy",
                    }
                    result = health.aggregate_health_status(components)

                    assert result == "unhealthy"


def test_a_component_already_unwell_keeps_its_own_status() -> None:
    from wavecore.api.routes import health

    with (
        patch.object(health, "check_storage_health", return_value="unhealthy"),
        patch.object(health, "check_configuration_health", return_value="healthy"),
        patch.object(health, "check_resource_health", return_value="degraded"),
    ):
        components = health.get_component_health()

    assert components == {
        "storage": "unhealthy",
        "database": "unhealthy",
        "execution_engine": "degraded",
    }
