/** useRunMirror: a tab follows the announced run to its end, whoever holds the session (REQ-5.2.7.15, RUNM-1). */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'

import { useLogStore } from '@/features/workbench/stores/log-store'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import type { MirroredRun } from '@/features/workbench/api/ownership'
import { useRunMirror } from '@/features/workbench/hooks/use-run-mirror'

const RUN: MirroredRun = {
  sessionId: 'run-session-1',
  testId: 'test-1',
  testName: 'Nightly Smoke',
  environmentId: 'env-1',
  environmentName: 'Staging',
  status: 'running',
  executionId: null,
  startedBy: 'person',
}

const OTHER_RUN: MirroredRun = { ...RUN, sessionId: 'run-session-2', testName: 'Other Test' }

const attach = vi.fn()
const detach = vi.fn()

interface Deps {
  run: MirroredRun | null
  isMirroring: boolean
  browsingAway?: boolean
  isHolderGone?: boolean
  localSessionId: string | null
  followRun?: string | null
  attach: typeof attach
  detach: typeof detach
}

function deps(overrides: Partial<Deps> = {}): Deps {
  return {
    run: null,
    isMirroring: true,
    localSessionId: null,
    attach,
    detach,
    ...overrides,
  }
}

function seedEntry(id: string) {
  useLogStore.getState().addEntry({
    id,
    timestamp: '2026-07-28T10:00:00.000Z',
    level: 'INFO',
    message: id,
    source: 'Plugin',
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  useWorkflowStore.getState().reset()
  useLogStore.getState().clearLogs()
  useLogStore.getState().setSessionId(null)
})

describe('useRunMirror - idle', () => {
  it('reports no mirrored run and attaches nothing', () => {
    const { result } = renderHook(() => useRunMirror(deps()))

    expect(result.current.mirroredRun).toBeNull()
    expect(attach).not.toHaveBeenCalled()
  })

  it('reports no mirrored run when a run exists but this tab is not mirroring', () => {
    const { result } = renderHook(() =>
      useRunMirror(deps({ run: RUN, isMirroring: false })),
    )

    expect(result.current.mirroredRun).toBeNull()
  })
})

describe('useRunMirror - activation', () => {
  it('exposes the announced run to a watcher', () => {
    const { result } = renderHook(() => useRunMirror(deps({ run: RUN })))

    expect(result.current.mirroredRun).toEqual(RUN)
  })

  it('runs the attach path once when the run is announced', () => {
    const { rerender } = renderHook((props: Deps) => useRunMirror(props), {
      initialProps: deps(),
    })

    rerender(deps({ run: RUN }))

    expect(attach).toHaveBeenCalledTimes(1)
    expect(attach).toHaveBeenCalledWith(RUN)
  })

  it('clears the watcher console at run start', () => {
    seedEntry('stale-line')
    const { rerender } = renderHook((props: Deps) => useRunMirror(props), {
      initialProps: deps(),
    })

    rerender(deps({ run: RUN }))

    expect(useLogStore.getState().entries).toEqual([])
  })

  it('keeps the backlog a tab already holds for that same run', () => {
    // A tab that loaded into the run is already bound to it and its console
    // holds the run's backlog; activation must not wipe what it just received.
    useLogStore.getState().setSessionId(RUN.sessionId)
    seedEntry('already-received-line')
    const { rerender } = renderHook((props: Deps) => useRunMirror(props), {
      initialProps: deps(),
    })

    rerender(deps({ run: RUN }))

    expect(useLogStore.getState().entries).toHaveLength(1)
    expect(useLogStore.getState().sessionId).toBe(RUN.sessionId)
  })

  it('binds the console to the run session', () => {
    const { rerender } = renderHook((props: Deps) => useRunMirror(props), {
      initialProps: deps(),
    })

    rerender(deps({ run: RUN }))

    expect(useLogStore.getState().sessionId).toBe(RUN.sessionId)
  })

  it('does not re-attach when the same run is re-announced', () => {
    const { rerender } = renderHook((props: Deps) => useRunMirror(props), {
      initialProps: deps({ run: RUN }),
    })
    attach.mockClear()

    rerender(deps({ run: { ...RUN } }))

    expect(attach).not.toHaveBeenCalled()
  })

  it('re-attaches when a different run is announced', () => {
    const { rerender } = renderHook((props: Deps) => useRunMirror(props), {
      initialProps: deps({ run: RUN }),
    })
    attach.mockClear()
    detach.mockClear()

    rerender(deps({ run: OTHER_RUN }))

    expect(detach).toHaveBeenCalledTimes(1)
    expect(attach).toHaveBeenCalledWith(OTHER_RUN)
    expect(useLogStore.getState().sessionId).toBe(OTHER_RUN.sessionId)
  })
})

describe('useRunMirror - deactivation', () => {
  it('drops back to the draft mirror when the run ends', () => {
    const { result, rerender } = renderHook((props: Deps) => useRunMirror(props), {
      initialProps: deps({ run: RUN }),
    })

    rerender(deps({ run: null }))

    expect(result.current.mirroredRun).toBeNull()
    expect(detach).toHaveBeenCalledTimes(1)
  })

  it('tells the detach that the run is no longer announced', () => {
    const { rerender } = renderHook((props: Deps) => useRunMirror(props), {
      initialProps: deps({ run: RUN }),
    })

    rerender(deps({ run: null, isMirroring: false }))

    expect(detach).toHaveBeenCalledWith(true)
  })

  it('follows on with its lines when the watcher takes the session over, and drops only the banner', () => {
    useWorkflowStore.getState().setEditingTest(RUN.testId, RUN.testName)
    const { result, rerender } = renderHook((props: Deps) => useRunMirror(props), {
      initialProps: deps({ run: RUN }),
    })
    expect(attach).toHaveBeenCalledTimes(1)
    seedEntry('run-line')

    rerender(deps({ run: RUN, isMirroring: false, localSessionId: RUN.sessionId }))

    expect(result.current.mirroredRun).toBeNull()
    expect(detach).not.toHaveBeenCalled()
    expect(attach).toHaveBeenCalledTimes(1)
    expect(useLogStore.getState().entries.map((e) => e.id)).toEqual(['run-line'])
  })

  it('keeps the streamed console readable after the run ends', () => {
    const { rerender } = renderHook((props: Deps) => useRunMirror(props), {
      initialProps: deps({ run: RUN }),
    })
    seedEntry('run-line')

    rerender(deps({ run: null }))

    expect(useLogStore.getState().entries.map((e) => e.id)).toEqual(['run-line'])
  })

  it('follows on when the holder of the run is taken over and watches', () => {
    useWorkflowStore.getState().setEditingTest(RUN.testId, RUN.testName)
    const { result, rerender } = renderHook((props: Deps) => useRunMirror(props), {
      initialProps: deps({ isMirroring: false, localSessionId: RUN.sessionId }),
    })
    rerender(deps({ run: RUN, isMirroring: false, localSessionId: RUN.sessionId }))
    seedEntry('own-line')

    rerender(deps({ run: RUN, isMirroring: true, localSessionId: RUN.sessionId }))

    expect(result.current.mirroredRun).toEqual(RUN)
    expect(detach).not.toHaveBeenCalled()
    expect(useLogStore.getState().entries.map((e) => e.id)).toEqual(['own-line'])
  })

  it('tears the mirror down on unmount', () => {
    const { unmount } = renderHook(() => useRunMirror(deps({ run: RUN })))
    detach.mockClear()

    unmount()

    expect(detach).toHaveBeenCalledTimes(1)
  })

  it('never detaches when it never attached', () => {
    const { unmount } = renderHook(() => useRunMirror(deps()))

    unmount()

    expect(detach).not.toHaveBeenCalled()
  })
})

describe('useRunMirror - the holder tab', () => {
  beforeEach(() => useWorkflowStore.getState().setEditingTest(RUN.testId, RUN.testName))

  it.each([
    ['another Test', 'test-9', 'Checkout'],
    ['no Test', null, null],
  ])('shows nothing of a run of a Test that is not open here: %s', (_case, id, name) => {
    useWorkflowStore.getState().setEditingTest(id, name)
    seedEntry('own-line')
    const { result, rerender } = renderHook((props: Deps) => useRunMirror(props), {
      initialProps: deps({ isMirroring: false }),
    })

    rerender(deps({ run: RUN, isMirroring: false }))

    expect(attach).not.toHaveBeenCalled()
    expect(result.current.mirroredRun).toBeNull()
    expect(useLogStore.getState().entries.map((e) => e.id)).toEqual(['own-line'])
  })

  it('attaches to a run of its open Test that this tab did not start', () => {
    const { rerender } = renderHook((props: Deps) => useRunMirror(props), {
      initialProps: deps({ isMirroring: false, localSessionId: null }),
    })

    rerender(deps({ run: RUN, isMirroring: false, localSessionId: null }))

    expect(attach).toHaveBeenCalledWith(RUN)
  })

  it('never reads as a watcher, so no banner is shown', () => {
    const { result } = renderHook(() =>
      useRunMirror(deps({ run: RUN, isMirroring: false, localSessionId: null })),
    )

    expect(result.current.mirroredRun).toBeNull()
  })

  it('does not re-attach to the run it started itself', () => {
    const { rerender } = renderHook((props: Deps) => useRunMirror(props), {
      initialProps: deps({ isMirroring: false, localSessionId: RUN.sessionId }),
    })

    rerender(deps({ run: RUN, isMirroring: false, localSessionId: RUN.sessionId }))

    expect(attach).not.toHaveBeenCalled()
  })

  it('leaves its own console alone for the run it started itself', () => {
    seedEntry('own-line')

    renderHook(() => useRunMirror(deps({ run: RUN, isMirroring: false, localSessionId: RUN.sessionId })))

    expect(useLogStore.getState().entries.map((e) => e.id)).toEqual(['own-line'])
  })

  it('leaves the end of the run it started itself to that run, which it hears on its own', () => {
    const own = { isMirroring: false, localSessionId: RUN.sessionId }
    const { rerender } = renderHook((props: Deps) => useRunMirror(props), {
      initialProps: deps({ ...own, run: RUN }),
    })

    rerender(deps({ ...own, run: null }))

    expect(detach).not.toHaveBeenCalled()
  })

  it('stays attached after the attach adopts the run session, until the run ends', () => {
    const { rerender } = renderHook((props: Deps) => useRunMirror(props), {
      initialProps: deps({ isMirroring: false, localSessionId: null }),
    })
    rerender(deps({ run: RUN, isMirroring: false, localSessionId: null }))
    expect(attach).toHaveBeenCalledTimes(1)

    rerender(deps({ run: RUN, isMirroring: false, localSessionId: RUN.sessionId }))
    expect(detach).not.toHaveBeenCalled()

    rerender(deps({ run: null, isMirroring: false, localSessionId: RUN.sessionId }))
    expect(detach).toHaveBeenCalledTimes(1)
    expect(attach).toHaveBeenCalledTimes(1)
  })

  it('stays attached when the tab mounts into a run and adopts its session', () => {
    const { rerender } = renderHook((props: Deps) => useRunMirror(props), {
      initialProps: deps({ run: RUN, isMirroring: false, localSessionId: null }),
    })
    expect(attach).toHaveBeenCalledTimes(1)

    rerender(deps({ run: RUN, isMirroring: false, localSessionId: RUN.sessionId }))

    expect(detach).not.toHaveBeenCalled()
  })

  it('moves to the next run of its open Test announced after the adopted one', () => {
    const { rerender } = renderHook((props: Deps) => useRunMirror(props), {
      initialProps: deps({ run: RUN, isMirroring: false, localSessionId: null }),
    })
    rerender(deps({ run: RUN, isMirroring: false, localSessionId: RUN.sessionId }))

    rerender(deps({ run: OTHER_RUN, isMirroring: false, localSessionId: RUN.sessionId }))

    expect(detach).toHaveBeenCalledTimes(1)
    expect(attach).toHaveBeenLastCalledWith(OTHER_RUN)
  })
})

describe('useRunMirror - a tab that came to follow a run', () => {
  const TRACKED: MirroredRun = { ...RUN, executionId: 'exec-1' }

  it('follows it as the holder with another Test open', () => {
    useWorkflowStore.getState().setEditingTest('test-9', 'Checkout')
    const { rerender } = renderHook((props: Deps) => useRunMirror(props), {
      initialProps: deps({ isMirroring: false, followRun: 'exec-1' }),
    })

    rerender(deps({ run: { ...TRACKED, executionId: 'exec-2' }, isMirroring: false, followRun: 'exec-1' }))
    expect(attach).not.toHaveBeenCalled()
    rerender(deps({ run: null, isMirroring: false, followRun: 'exec-1' }))
    rerender(deps({ run: TRACKED, isMirroring: false, followRun: 'exec-1' }))

    expect(attach).toHaveBeenCalledExactlyOnceWith(TRACKED)
  })
})

describe('useRunMirror - free browsing', () => {
  it('follows a run it showed on its own again when it comes back to it', () => {
    const shown = { run: RUN, localSessionId: RUN.sessionId }
    const { rerender } = renderHook((props: Deps) => useRunMirror(props), { initialProps: deps(shown) })
    expect(attach).not.toHaveBeenCalled()
    rerender(deps({ ...shown, browsingAway: true }))
    expect(detach).toHaveBeenCalledExactlyOnceWith(false)

    rerender(deps(shown))

    expect(attach).toHaveBeenCalledExactlyOnceWith(RUN)
  })

  it('never attaches for a browsing watcher', () => {
    const { result } = renderHook(() =>
      useRunMirror(deps({ run: RUN, browsingAway: true })),
    )

    expect(attach).not.toHaveBeenCalled()
    expect(result.current.mirroredRun).toBeNull()
  })

  it('detaches when the watcher browses away mid-run', () => {
    const { result, rerender } = renderHook((props: Deps) => useRunMirror(props), {
      initialProps: deps({ run: RUN }),
    })
    expect(attach).toHaveBeenCalledTimes(1)

    rerender(deps({ run: RUN, browsingAway: true }))

    expect(detach).toHaveBeenCalledTimes(1)
    expect(result.current.mirroredRun).toBeNull()
  })

  it('follows a run to its announced end when its holder is gone, whoever holds next', () => {
    const { rerender } = renderHook((props: Deps) => useRunMirror(props), {
      initialProps: deps({ run: RUN }),
    })
    expect(attach).toHaveBeenCalledTimes(1)

    rerender(deps({ run: RUN, browsingAway: true, isHolderGone: true }))
    expect(detach).not.toHaveBeenCalled()
    rerender(deps({ run: RUN, browsingAway: true, isHolderGone: false }))
    expect(detach).not.toHaveBeenCalled()
    rerender(deps({ run: null, browsingAway: true, isHolderGone: false }))

    expect(detach).toHaveBeenCalledExactlyOnceWith(true)
    expect(attach).toHaveBeenCalledTimes(1)
  })

  it('keeps the streamed console entries when browsing away', () => {
    const { rerender } = renderHook((props: Deps) => useRunMirror(props), {
      initialProps: deps({ run: RUN }),
    })
    seedEntry('streamed-line')

    rerender(deps({ run: RUN, browsingAway: true }))

    expect(useLogStore.getState().entries.map((e) => e.id)).toEqual(['streamed-line'])
  })

  it('re-attaches with a fresh console when the watcher rejoins', () => {
    const { result, rerender } = renderHook((props: Deps) => useRunMirror(props), {
      initialProps: deps({ run: RUN, browsingAway: true }),
    })
    seedEntry('browsed-line')

    rerender(deps({ run: RUN, browsingAway: false }))

    expect(attach).toHaveBeenCalledTimes(1)
    expect(attach).toHaveBeenCalledWith(RUN)
    expect(useLogStore.getState().entries).toEqual([])
    expect(result.current.mirroredRun).toEqual(RUN)
  })
})
