/** REQ-4.7.17: the defaults of the runtime and console options, read once when the app starts. */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { startWorkbenchDefaultsHydration, useWorkbenchDefaultsStore } from '@/stores/workbench-defaults-store'

const get = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api', async (original) => ({ ...(await original<object>()), apiClient: { get } }))

const SAVED = {
  '/settings/log-level': { level: 'WARN', run_level: 'DEBUG' },
  '/settings/workbench-defaults': {
    runtime_options: { reset_state_on_run: true, pause_on_errors: false, pause_on_first_block: true },
    console: { timestamps: false, level: true, source: false, system_logs: true, text_size: 14 },
  },
} as Record<string, object>

describe('workbench defaults store', () => {
  beforeEach(() => {
    get.mockReset()
    useWorkbenchDefaultsStore.setState(useWorkbenchDefaultsStore.getInitialState(), true)
  })

  it('holds the shipped defaults until the first read answers', () => {
    expect(useWorkbenchDefaultsStore.getState()).toMatchObject({
      hydrated: false,
      runLogLevel: 'INFO',
      runtimeOptions: { resetStateOnRun: false, pauseOnErrors: false, pauseOnFirstBlock: false },
      console: { showTimestamps: true, showLevel: true, showSource: true, showSystemLogs: true, fontSize: 12 },
    })
  })

  it('takes the saved defaults and Run Log Level', async () => {
    get.mockImplementation(async (path: string) => ({ data: SAVED[path] }))
    await useWorkbenchDefaultsStore.getState().hydrate()
    expect(useWorkbenchDefaultsStore.getState()).toMatchObject({
      hydrated: true,
      runLogLevel: 'DEBUG',
      runtimeOptions: { resetStateOnRun: true, pauseOnErrors: false, pauseOnFirstBlock: true },
      console: { showTimestamps: false, showLevel: true, showSource: false, showSystemLogs: true, fontSize: 14 },
    })
  })

  it('keeps the shipped defaults and reports once when the read fails', async () => {
    get.mockRejectedValue(new Error('No connection'))
    const report = vi.fn()
    startWorkbenchDefaultsHydration(report)
    startWorkbenchDefaultsHydration(report)
    await vi.waitFor(() => expect(report).toHaveBeenCalledTimes(1))
    expect(useWorkbenchDefaultsStore.getState()).toMatchObject({ hydrated: true, runLogLevel: 'INFO' })
    expect(useWorkbenchDefaultsStore.getState().loadError).toBe(report.mock.calls[0][0])
  })
})
