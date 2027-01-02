/** REQ-3.2.1.2, REQ-4.7.17: what was changed by hand on the open canvas, over the saved defaults. */

import { beforeEach, describe, expect, it } from 'vitest'
import {
  readDisplayOptions,
  readRuntimeOptions,
  useCanvasOptionsStore,
} from '@/features/workbench/stores/canvas-options-store'
import { useWorkbenchDefaultsStore } from '@/stores/workbench-defaults-store'

const store = () => useCanvasOptionsStore.getState()
const DEFAULTS = { logLevel: 'INFO', resetStateOnRun: false, pauseOnErrors: false, pauseOnFirstBlock: false }

describe('canvas options store', () => {
  beforeEach(() => {
    sessionStorage.clear()
    useWorkbenchDefaultsStore.setState(useWorkbenchDefaultsStore.getInitialState(), true)
    store().clear()
  })

  it('starts on the defaults and follows a saved change of them', () => {
    expect(readRuntimeOptions()).toEqual(DEFAULTS)
    useWorkbenchDefaultsStore.setState({ runLogLevel: 'WARN' })
    expect(readRuntimeOptions().logLevel).toBe('WARN')
  })

  it('keeps a change made by hand when the defaults change', () => {
    store().setRuntimeOptions({ logLevel: 'DEBUG', pauseOnErrors: true })
    useWorkbenchDefaultsStore.setState({ runLogLevel: 'ERROR' })
    expect(readRuntimeOptions()).toEqual({ ...DEFAULTS, logLevel: 'DEBUG', pauseOnErrors: true })
    // The defaults themselves never move with a change on the canvas.
    expect(useWorkbenchDefaultsStore.getState().runtimeOptions.pauseOnErrors).toBe(false)
  })

  it('restores one menu and leaves the other', () => {
    store().setRuntimeOptions({ resetStateOnRun: true })
    store().setDisplayOptions({ fontSize: 16 })
    store().restoreRuntimeOptions()
    expect(readRuntimeOptions()).toEqual(DEFAULTS)
    expect(readDisplayOptions().fontSize).toBe(16)
    store().restoreDisplayOptions()
    expect(readDisplayOptions().fontSize).toBe(12)
  })

  it('keeps the two "Don\'t ask again" choices apart', () => {
    const choices = { consoleLogs: false, variableValues: true, inputValues: false, files: true }
    store().setResetChoices(choices)
    expect(store().resetChoices).toEqual(choices)
    expect(store().skipFileWindow).toBe(false)
    store().setSkipFileWindow(true)
    expect(store().skipFileWindow).toBe(true)
  })

  it('keeps everything over a page load in the same tab', () => {
    store().setRuntimeOptions({ logLevel: 'DEBUG' })
    store().setSkipFileWindow(true)
    const kept = Object.values({ ...sessionStorage }).join('')
    expect(kept).toContain('DEBUG')
    expect(kept).toContain('skipFileWindow')
    expect(Object.values({ ...localStorage }).join('')).not.toContain('skipFileWindow')
  })

  it('forgets all of it when the canvas closes', () => {
    store().setRuntimeOptions({ logLevel: 'DEBUG', pauseOnFirstBlock: true })
    store().setDisplayOptions({ showSource: false })
    store().setResetChoices({ consoleLogs: true, variableValues: true, inputValues: false, files: true })
    store().setSkipFileWindow(true)
    store().clear()
    expect(readRuntimeOptions()).toEqual(DEFAULTS)
    expect(readDisplayOptions().showSource).toBe(true)
    expect(store().resetChoices).toBeNull()
    expect(store().skipFileWindow).toBe(false)
  })
})
