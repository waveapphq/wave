/** REQ-3.2.1.2, REQ-4.7.17: applied defaults reach a run of the open canvas that goes, and no other run. */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { pushToLiveRun } from '@/features/workbench/lib/live-options'
import { readRuntimeOptions, useCanvasOptionsStore, type RuntimeOptions } from '@/features/workbench/stores/canvas-options-store'

const api = vi.hoisted(() => ({ getCurrentSession: vi.fn(), updateLogLevel: vi.fn(), updateDebugOptions: vi.fn() }))
vi.mock('@/features/workbench/api/workbench', () => ({ workbenchApi: api }))

const RUN = { session_id: 's-1', status: 'running', execution_id: null, parent_execution_id: null }
const report = vi.fn()

/** Applies the options over the ones the canvas had. */
async function apply(changes: Partial<RuntimeOptions>) {
  const before = readRuntimeOptions()
  useCanvasOptionsStore.getState().setRuntimeOptions(changes)
  await pushToLiveRun(before, report)
}

beforeEach(() => {
  vi.resetAllMocks()
  useCanvasOptionsStore.getState().clear()
  api.getCurrentSession.mockResolvedValue(RUN)
  api.updateLogLevel.mockResolvedValue(undefined)
  api.updateDebugOptions.mockResolvedValue({})
})

describe('pushToLiveRun', () => {
  it.each(['running', 'paused'])('sends Log Level and Pause on Errors to a run that is %s', async (status) => {
    api.getCurrentSession.mockResolvedValue({ ...RUN, status })
    await apply({ logLevel: 'DEBUG', pauseOnErrors: true })
    expect(api.updateLogLevel).toHaveBeenCalledExactlyOnceWith('s-1', 'DEBUG')
    expect(api.updateDebugOptions).toHaveBeenCalledExactlyOnceWith('s-1', { pause_on_errors: true })
    expect(report).not.toHaveBeenCalled()
  })

  it('sends only what changed', async () => {
    await apply({ logLevel: 'WARN' })
    expect(api.updateLogLevel).toHaveBeenCalledExactlyOnceWith('s-1', 'WARN')
    expect(api.updateDebugOptions).not.toHaveBeenCalled()
  })

  it('does not read the session when neither of the two changed', async () => {
    await apply({ resetStateOnRun: true })
    expect(readRuntimeOptions().resetStateOnRun).toBe(true)
    expect(api.getCurrentSession).not.toHaveBeenCalled()
    expect(api.updateLogLevel).not.toHaveBeenCalled()
    expect(api.updateDebugOptions).not.toHaveBeenCalled()
  })

  it.each([
    ['a Test run started outside the Workbench', { ...RUN, execution_id: 'exec-1' }],
    ['a Test of a Suite run', { ...RUN, parent_execution_id: 'exec-1' }],
    ['a finished run', { ...RUN, status: 'passed' }],
    ['no run', null],
  ])('sends nothing to %s', async (_name, session) => {
    api.getCurrentSession.mockResolvedValue(session)
    await expect(apply({ logLevel: 'DEBUG', pauseOnErrors: true })).resolves.toBeUndefined()
    expect(api.getCurrentSession).toHaveBeenCalledOnce()
    expect(api.updateLogLevel).not.toHaveBeenCalled()
    expect(api.updateDebugOptions).not.toHaveBeenCalled()
  })

  it('says for each refused change that the run keeps the previous setting', async () => {
    api.updateLogLevel.mockRejectedValue(new Error('No connection'))
    api.updateDebugOptions.mockRejectedValue(new Error('The run has ended'))
    await apply({ logLevel: 'DEBUG', pauseOnErrors: true })
    await vi.waitFor(() => expect(report).toHaveBeenCalledTimes(2))
    expect(report).toHaveBeenCalledWith('The run keeps the previous setting: No connection', 'Log Level Not Applied')
    expect(report).toHaveBeenCalledWith(
      'The run keeps the previous setting: The run has ended',
      'Pause on Errors Not Applied',
    )
  })
})
