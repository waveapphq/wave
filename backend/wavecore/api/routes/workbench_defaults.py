"""GET/PUT /settings/workbench-defaults - what each opened Test or Function starts with."""

from datetime import UTC, datetime

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, StrictBool, StrictInt

from wavecore.api.services import workbench_defaults

router = APIRouter(prefix="/settings", tags=["Settings"])


class RuntimeOptionsUpdate(BaseModel):
    """Partial update of the runtime options (omitted fields stay unchanged)."""

    model_config = ConfigDict(extra="forbid")

    reset_state_on_run: StrictBool | None = None
    pause_on_errors: StrictBool | None = None
    pause_on_first_block: StrictBool | None = None


class ConsoleOptionsUpdate(BaseModel):
    """Partial update of the console options (omitted fields stay unchanged)."""

    model_config = ConfigDict(extra="forbid")

    timestamps: StrictBool | None = None
    level: StrictBool | None = None
    source: StrictBool | None = None
    system_logs: StrictBool | None = None
    text_size: StrictInt | None = None


class WorkbenchDefaultsRequest(BaseModel):
    """The options to save, in one write."""

    model_config = ConfigDict(extra="forbid")

    runtime_options: RuntimeOptionsUpdate = RuntimeOptionsUpdate()
    console: ConsoleOptionsUpdate = ConsoleOptionsUpdate()


class RuntimeOptions(BaseModel):
    """The runtime options in force."""

    reset_state_on_run: bool
    pause_on_errors: bool
    pause_on_first_block: bool


class ConsoleOptions(BaseModel):
    """The console options in force."""

    timestamps: bool
    level: bool
    source: bool
    system_logs: bool
    text_size: int


class WorkbenchDefaultsResponse(BaseModel):
    """Every default with a response timestamp."""

    runtime_options: RuntimeOptions
    console: ConsoleOptions
    timestamp: str


def _current_response() -> WorkbenchDefaultsResponse:
    defaults = workbench_defaults.current()
    return WorkbenchDefaultsResponse(
        runtime_options=RuntimeOptions(**defaults["runtime_options"]),
        console=ConsoleOptions(**defaults["console"]),
        timestamp=datetime.now(UTC).isoformat().replace("+00:00", "Z"),
    )


@router.get("/workbench-defaults")
async def get_workbench_defaults() -> WorkbenchDefaultsResponse:
    """Return the defaults of the runtime and console options."""
    return _current_response()


@router.put("/workbench-defaults")
async def set_workbench_defaults(body: WorkbenchDefaultsRequest) -> WorkbenchDefaultsResponse:
    """Save any subset of the defaults."""
    workbench_defaults.save(body.model_dump(exclude_none=True))
    return _current_response()
