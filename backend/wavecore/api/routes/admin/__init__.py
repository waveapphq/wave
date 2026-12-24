"""Admin routes package."""

from wavecore.api.routes.admin.bulk_routes import router as bulk_router
from wavecore.api.routes.admin.routes import router

__all__ = ["bulk_router", "router"]
