/** RVIEW-9: the source width and a report's columns, the display settings this browser keeps. */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const STORAGE_KEY = 'wave-console-display-settings'

const KEPT = { showTimestamps: true, showLevel: true, showSource: true, sourceWidth: 20 }
const DEFAULTS = { ...KEPT, showSystemLogs: true, fontSize: 12 }

async function loadStore() {
  const module = await import('../../../../src/components/shared/console/display-settings-store')
  return module.useDisplaySettingsStore
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  vi.resetModules()
})

describe('display-settings store - defaults', () => {
  it('starts with every column shown at the default width', async () => {
    const useDisplaySettingsStore = await loadStore()

    expect(useDisplaySettingsStore.getState().settings).toEqual(KEPT)
  })

  it('exports the canonical default beside the store', async () => {
    const { DEFAULT_DISPLAY_SETTINGS } = await import(
      '../../../../src/components/shared/console/display-settings-store'
    )

    expect(DEFAULT_DISPLAY_SETTINGS).toEqual(DEFAULTS)
  })
})

describe('display-settings store - updates', () => {
  it('updates a single setting and preserves the rest', async () => {
    const useDisplaySettingsStore = await loadStore()

    useDisplaySettingsStore.getState().updateSettings({ showTimestamps: false })

    const { settings } = useDisplaySettingsStore.getState()
    expect(settings.showTimestamps).toBe(false)
    expect(settings.showLevel).toBe(true)
    expect(settings.showSource).toBe(true)
  })

  it('updates several settings at once', async () => {
    const useDisplaySettingsStore = await loadStore()

    useDisplaySettingsStore.getState().updateSettings({
      showTimestamps: false,
      showLevel: false,
      showSource: false,
    })

    expect(useDisplaySettingsStore.getState().settings).toEqual({
      ...KEPT,
      showTimestamps: false,
      showLevel: false,
      showSource: false,
    })
  })

  it('carries the source column width', async () => {
    const useDisplaySettingsStore = await loadStore()

    useDisplaySettingsStore.getState().updateSettings({ sourceWidth: 34 })

    expect(useDisplaySettingsStore.getState().settings.sourceWidth).toBe(34)
  })
})

describe('display-settings store - per-browser persistence', () => {
  it('writes the choice to local storage under a wave-prefixed key', async () => {
    const useDisplaySettingsStore = await loadStore()

    useDisplaySettingsStore.getState().updateSettings({ showSource: false, sourceWidth: 25 })

    const raw = localStorage.getItem(STORAGE_KEY)
    expect(raw).not.toBeNull()
    expect(JSON.parse(raw as string).state.settings).toMatchObject({
      showSource: false,
      sourceWidth: 25,
    })
  })

  it('reads back the columns and the width, not the rest an older version stored', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        state: { settings: { ...DEFAULTS, showTimestamps: false, sourceWidth: 31, fontSize: 17 } },
        version: 1,
      }),
    )

    const useDisplaySettingsStore = await loadStore()

    expect(useDisplaySettingsStore.getState().settings).toEqual({ ...KEPT, showTimestamps: false, sourceWidth: 31 })
  })

  it('falls back to the defaults when nothing is stored', async () => {
    const useDisplaySettingsStore = await loadStore()

    expect(useDisplaySettingsStore.getState().settings).toEqual(KEPT)
  })

  it('survives a partial stored payload by keeping the missing defaults', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ state: { settings: { showLevel: false } }, version: 1 }),
    )

    const useDisplaySettingsStore = await loadStore()

    const { settings } = useDisplaySettingsStore.getState()
    expect(settings.showLevel).toBe(false)
    expect(settings.sourceWidth).toBe(20)
  })
})
