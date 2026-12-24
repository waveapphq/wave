/** REQ-3.4.2.7, REQ-5.2.1.23: the one step every way out of an open canvas runs. */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useFunctionView } from '@/features/functions/canvas/use-function-view'
import { closeCanvas, leaveIdleCanvas } from '@/features/workbench/lib/clear-session'
import { readRuntimeOptions, useCanvasOptionsStore } from '@/features/workbench/stores/canvas-options-store'
import { useLogStore } from '@/features/workbench/stores/log-store'
import { useWorkflowStore, type NodeType } from '@/features/workbench/stores/workflow-store'
import { useTestLifecycle } from '@/features/workbench/live/use-test-lifecycle'
import { createSimpleRouterWrapper } from '../../../utils/router-test-utils'

const clearSession = vi.hoisted(() => vi.fn())
vi.mock('@/features/workbench/api/workbench', () => ({ workbenchApi: { clearSession } }))
// What opens next is never read to its end here.
vi.mock('@/features/functions/api/functions-api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getFunctionVersion: vi.fn(() => new Promise(() => {})),
}))
vi.mock('@/features/tests/api/crud', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchTest: vi.fn(() => new Promise(() => {})),
  fetchTestWorkflow: vi.fn(() => new Promise(() => {})),
}))
vi.mock('@/features/tests/api/validation', () => ({ validateTest: vi.fn(() => new Promise(() => {})) }))
vi.mock('@/features/settings/api/global-variables/crud', () => ({ fetchSystemVariables: vi.fn(async () => ({})) }))

describe('closeCanvas', () => {
  beforeEach(() => {
    clearSession.mockReset().mockResolvedValue({ cleared: true })
    useLogStore.getState().clearLogs()
    useLogStore.getState().addEntry({
      id: 'l-1',
      timestamp: '2026-12-22T06:38:50.324Z',
      level: 'WARN',
      message: "Input 'who' is not used",
      source: 'Function',
    })
    useCanvasOptionsStore.getState().setRuntimeOptions({ logLevel: 'DEBUG', pauseOnErrors: true })
    useCanvasOptionsStore.getState().setSkipFileWindow(true)
  })

  it('drops the lines, the options, the choices and the server session', async () => {
    const report = vi.fn()
    await expect(closeCanvas(report)).resolves.toBe(true)
    expect(useLogStore.getState().entries).toEqual([])
    expect(readRuntimeOptions()).toMatchObject({ logLevel: 'INFO', pauseOnErrors: false })
    expect(useCanvasOptionsStore.getState().skipFileWindow).toBe(false)
    // No body: the server drops everything, the files included.
    expect(clearSession.mock.calls).toEqual([[]])
    expect(report).not.toHaveBeenCalled()
  })

  it('says so when the server still holds the session', async () => {
    clearSession.mockRejectedValue(new Error('No connection'))
    const report = vi.fn()
    await expect(closeCanvas(report)).resolves.toBe(false)
    expect(report).toHaveBeenCalledWith(
      'The workbench session is still open on the server: No connection',
      'Session Not Cleared',
    )
  })
})

describe('opening something else over a clean canvas with no run', () => {
  const report = vi.fn()
  const onCanvasLeft = () => leaveIdleCanvas(report)

  function openFunction() {
    const params = { executionActive: false, setShowSwitchDialog: vi.fn(), setPendingEditTestId: vi.fn(), onCanvasLeft }
    const wrapper = createSimpleRouterWrapper(['/workbench?viewFunction=fn-1&version=1.0.0'])
    renderHook(() => useFunctionView(params), { wrapper })
  }
  function openTest() {
    const params = {
      setValidationErrors: vi.fn(),
      setValidationFatal: vi.fn(),
      setValidationMode: vi.fn(),
      setShowValidationErrorDialog: vi.fn(),
      workbenchStatus: 'idle',
      isSessionRecoveryComplete: true,
      recoveredTestId: null,
      setShowSwitchTestDialog: vi.fn(),
      setIsNewTestMode: vi.fn(),
      onCanvasLeft,
    } as const
    renderHook(() => useTestLifecycle(params), { wrapper: createSimpleRouterWrapper(['/workbench?editTest=test-2']) })
  }

  beforeEach(() => {
    localStorage.clear()
    report.mockReset()
    clearSession.mockReset().mockResolvedValue({ cleared: true })
    useCanvasOptionsStore.getState().clear()
    useCanvasOptionsStore.getState().setRuntimeOptions({ logLevel: 'DEBUG', pauseOnErrors: true })
    const store = useWorkflowStore.getState()
    store.reset()
    store.setNodes([{ id: 'n-1', type: 'workflowNode', position: { x: 0, y: 0 }, data: {} } as NodeType], {
      skipDirty: true,
    })
    store.setEditingTest('test-1', 'First')
    store.markSaved()
  })

  it.each([
    ['a Function', openFunction],
    ['another Test', openTest],
  ])('drops the options and asks the server nothing: %s', async (_what, open) => {
    open()
    await vi.waitFor(() => expect(readRuntimeOptions()).toMatchObject({ logLevel: 'INFO', pauseOnErrors: false }))
    expect(clearSession).not.toHaveBeenCalled()
  })

  it.each([
    ['lines', 'a Function', openFunction, { keepsLines: true, keepsFiles: false }],
    ['files', 'another Test', openTest, { keepsLines: false, keepsFiles: true }],
  ])('clears the server too when a reset kept %s: %s', async (_kept, _what, open, kept) => {
    useCanvasOptionsStore.getState().setKept(kept)
    open()
    await vi.waitFor(() => expect(readRuntimeOptions()).toMatchObject({ logLevel: 'INFO', pauseOnErrors: false }))
    expect(clearSession.mock.calls).toEqual([[]])
    expect(useCanvasOptionsStore.getState()).toMatchObject({ keepsLines: false, keepsFiles: false })
  })

  /** A page load brings back which Test was open, before any of its Blocks. */
  function loadPage(testId: string | null) {
    const store = useWorkflowStore.getState()
    store.reset()
    if (testId) store.setEditingTest(testId, 'First')
  }

  it('drops the options of a Test when a page load opens a Function in its place', async () => {
    loadPage('test-1')
    openFunction()
    await vi.waitFor(() => expect(readRuntimeOptions()).toMatchObject({ logLevel: 'INFO', pauseOnErrors: false }))
  })

  it('clears what a reset of a Test kept when a page load opens a Function in its place', async () => {
    useCanvasOptionsStore.getState().setKept({ keepsLines: true, keepsFiles: true })
    loadPage('test-1')
    openFunction()
    await vi.waitFor(() => expect(clearSession.mock.calls).toEqual([[]]))
    await vi.waitFor(() =>
      expect(useCanvasOptionsStore.getState()).toMatchObject({ keepsLines: false, keepsFiles: false }),
    )
  })

  it('keeps the options of a Function over a page load of its own address', async () => {
    loadPage(null)
    openFunction()
    await vi.waitFor(() => expect(useWorkflowStore.getState().functionViewMode?.functionId).toBe('fn-1'))
    expect(readRuntimeOptions()).toMatchObject({ logLevel: 'DEBUG', pauseOnErrors: true })
    expect(clearSession).not.toHaveBeenCalled()
  })
})
