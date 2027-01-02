"""Stand-ins for the clock and the sleeps of the module under test."""

import asyncio
from collections.abc import Callable
from datetime import UTC, datetime, timedelta, tzinfo
from typing import Any, Literal

TURNS = 50


async def drain_loop(turns: int = TURNS) -> None:
    """Let every ready task run its next steps, with no time passing."""
    for _ in range(turns):
        await asyncio.sleep(0)


async def wait_until(reached: Callable[[], bool], turns: int = 10_000) -> None:
    """Turn the loop until ``reached`` holds."""
    for _ in range(turns):
        if reached():
            return
        await asyncio.sleep(0)
    raise AssertionError(f"not reached in {turns} loop turns")


class WaitedEvent(asyncio.Event):
    """An event that tells when something first waits on it."""

    def __init__(self) -> None:
        super().__init__()
        self.waited = asyncio.Event()

    async def wait(self) -> Literal[True]:
        self.waited.set()
        return await super().wait()


class FakeClock:
    """A clock that moves only when the test moves it."""

    def __init__(self, now: float = 1000.0) -> None:
        self.now = now

    def advance(self, seconds: float) -> None:
        self.now += seconds

    def monotonic(self) -> float:
        return self.now

    def time(self) -> float:
        return self.now


class FakeDatetime:
    """Stands in for the ``datetime`` class: ``now`` moves only when the test moves it."""

    def __init__(self) -> None:
        self._now = datetime(2026, 1, 1, tzinfo=UTC)

    def advance(self, seconds: float) -> None:
        self._now += timedelta(seconds=seconds)

    def now(self, tz: tzinfo | None = None) -> datetime:
        return self._now.astimezone(tz)


class HeldSleeps:
    """Stands in for ``asyncio`` in one module: each sleep waits until the test releases it."""

    def __init__(self, clock: FakeClock | None = None) -> None:
        self.delays: list[float] = []
        self.canceled: list[float] = []
        self.clock = clock
        self._held: list[tuple[float, asyncio.Event]] = []

    def __getattr__(self, name: str) -> Any:
        return getattr(asyncio, name)

    async def sleep(self, delay: float, result: Any = None) -> Any:
        release = asyncio.Event()
        self.delays.append(delay)
        self._held.append((delay, release))
        try:
            await release.wait()
        except asyncio.CancelledError:
            self.canceled.append(delay)
            raise
        return result

    async def wait_held(self, count: int = 1) -> None:
        """Wait until ``count`` sleeps have begun."""
        await wait_until(lambda: len(self.delays) >= count)

    def release(self) -> None:
        """End every held sleep, with the clock moved by the longest of them."""
        held, self._held = self._held, []
        if self.clock is not None and held:
            self.clock.advance(max(delay for delay, _ in held))
        for _, event in held:
            event.set()
