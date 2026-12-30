/** REQ-4.7.16, REQ-4.7.17, REQ-4.7.18: the four General pages over the settings endpoints, and the window that applies saved defaults. */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { ToastContainer, ToastProvider } from '@/components/ui/toast'
import { SettingsContainer } from '@/features/settings/container/container'
import {
  readDisplayOptions,
  readRuntimeOptions,
  useCanvasOptionsStore,
} from '@/features/workbench/stores/canvas-options-store'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { useMaskingSettingsStore } from '@/stores/masking-settings-store'
import { useTimezoneStore } from '@/stores/timezone-store'
import { useWorkbenchDefaultsStore } from '@/stores/workbench-defaults-store'

const { get, put, patch } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), patch: vi.fn() }))
vi.mock('@/lib/api', async (original) => ({ ...(await original<object>()), apiClient: { get, put, patch } }))

const LEVELS = { level: 'INFO', run_level: 'INFO' }
const DEFAULTS = {
  runtime_options: { reset_state_on_run: false, pause_on_errors: false, pause_on_first_block: false },
  console: { timestamps: true, level: true, source: true, system_logs: true, text_size: 12 },
}
const MASKING = { run_output: false, test_variables: false, shared_variables: false, credential_inputs: false }
const SAVED: Record<string, object> = {
  '/settings/log-level': LEVELS,
  '/settings/workbench-defaults': DEFAULTS,
  '/settings/secret-masking': MASKING,
}

/** The server's answer to a write: what it holds with the change on top, one level deep. */
function written(path: string, change: Record<string, unknown>) {
  const saved = SAVED[path] as Record<string, unknown>
  return Object.fromEntries(
    Object.entries(saved).map(([key, value]) => [
      key,
      typeof value === 'object' ? { ...value, ...(change[key] as object) } : (change[key] ?? value),
    ]),
  )
}

async function open(page: string, title: string) {
  const router = createMemoryRouter([{ path: '/settings/*', element: <SettingsContainer /> }], {
    initialEntries: [`/settings/general/${page}`],
  })
  render(
    <ToastProvider>
      <ToastContainer />
      <RouterProvider router={router} />
    </ToastProvider>,
  )
  await screen.findByRole('heading', { name: title })
  return router
}
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }))
const flip = (name: string) => userEvent.click(screen.getByRole('switch', { name }))
async function pick(name: string, value: string) {
  await userEvent.click(await screen.findByRole('combobox', { name }))
  await userEvent.click(screen.getByRole('option', { name: value }))
}
const openTest = (name: string | null) =>
  act(() => {
    useWorkflowStore.getState().setNodes([{ id: 'n', type: 'workflowNode', position: { x: 0, y: 0 }, data: {} }] as never)
    if (name) useWorkflowStore.getState().setEditingTest('test-1', name)
  })

beforeEach(() => {
  get.mockReset().mockImplementation(async (path: string) => ({ data: SAVED[path] }))
  put.mockReset().mockImplementation(async (path: string, change: Record<string, unknown>) => ({ data: written(path, change) }))
  patch.mockReset().mockResolvedValue({ data: {} })
  useWorkflowStore.getState().reset()
  useWorkflowStore.getState().clearEditingTest()
  useCanvasOptionsStore.getState().clear()
  useWorkbenchDefaultsStore.setState(useWorkbenchDefaultsStore.getInitialState(), true)
  useMaskingSettingsStore.setState(useMaskingSettingsStore.getInitialState(), true)
  useTimezoneStore.setState({ mode: 'local' })
})

describe('Logging', () => {
  it('tells the two levels apart', async () => {
    await open('logging', 'Logging')
    expect(await screen.findByRole('combobox', { name: 'WAVE Log Level' })).toHaveAccessibleDescription(
      'What the WAVE server writes to its own log.',
    )
    expect(screen.getByRole('combobox', { name: 'Run Log Level' })).toHaveAccessibleDescription(
      'What Tests, Suites, Regressions and Functions write when they run.',
    )
  })

  it('saves both levels in one write and tells the Workbench', async () => {
    await open('logging', 'Logging')
    await pick('WAVE Log Level', 'WARN')
    await pick('Run Log Level', 'DEBUG')
    await press('Save')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled())
    expect(put.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['/settings/log-level', { level: 'WARN', run_level: 'DEBUG' }],
    ])
    expect(readRuntimeOptions().logLevel).toBe('DEBUG')
  })

  it.each(['WAVE Log Level', 'Run Log Level'])('keeps the level names of %s out of page translation', async (name) => {
    await open('logging', 'Logging')
    const select = await screen.findByRole('combobox', { name })
    expect(select).toHaveAttribute('translate', 'no')
    await userEvent.click(select)
    expect(screen.getByRole('listbox')).toHaveAttribute('translate', 'no')
  })
})

describe('Workbench', () => {
  const SUBTITLE = 'What each Test or Function starts with. Changes made in the Workbench last until it is closed.'

  it('describes every option', async () => {
    await open('workbench', 'Workbench')
    expect(screen.getByText(SUBTITLE)).toBeInTheDocument()
    const helps = {
      'Reset State on Run': 'Clears what the last run left before each Run or Debug from the toolbar.',
      'Pause on Errors': 'Stops at the failed Block until the run is continued.',
      'Pause on First Block': 'Stops before the first Block runs. Applies to Debug only.',
      Timestamps: 'Column with the time of each line.',
      Level: 'Column with the log level of each line.',
      Source: 'Column with the Block that wrote each line.',
      'System Logs': 'Lines WAVE writes itself, such as the start and end of a run.',
    }
    await screen.findByRole('switch', { name: 'Timestamps' })
    for (const [name, help] of Object.entries(helps)) {
      expect(screen.getByRole('switch', { name })).toHaveAccessibleDescription(help)
    }
    expect(screen.getByText('Size of the console text in pixels, 10 to 18.')).toBeInTheDocument()
    expect(screen.getByText('Follows Run Log Level, which all runs share.')).toBeInTheDocument()
  })

  it('shows Run Log Level and links to the Logging page', async () => {
    const router = await open('workbench', 'Workbench')
    await screen.findByRole('switch', { name: 'Timestamps' })
    expect(screen.queryByRole('combobox', { name: 'Log Level' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('link', { name: 'Change in Logging' }))
    expect(router.state.location.pathname).toBe('/settings/general/logging')
  })

  it('saves what changed in one write, and an untouched canvas starts with it', async () => {
    await open('workbench', 'Workbench')
    await screen.findByRole('switch', { name: 'Timestamps' })
    await flip('Pause on Errors')
    await press('Increase text size')
    await press('Save')
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    expect(put.mock.calls[0].slice(0, 2)).toEqual([
      '/settings/workbench-defaults',
      { runtime_options: { pause_on_errors: true }, console: { text_size: 13 } },
    ])
    // No Test is open, so nothing asked.
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    await waitFor(() => expect(readRuntimeOptions().pauseOnErrors).toBe(true))
    expect(readDisplayOptions().fontSize).toBe(13)
  })

  it('asks before it is left with unsaved changes', async () => {
    await open('workbench', 'Workbench')
    await screen.findByRole('switch', { name: 'Timestamps' })
    await flip('Timestamps')
    await userEvent.click(screen.getByRole('link', { name: 'Environments' }))
    expect(screen.getByRole('dialog', { name: 'Unsaved changes' })).toBeInTheDocument()
    expect(put).not.toHaveBeenCalled()
  })
})

describe('Time Zone', () => {
  it('keeps the choice in this browser, with no server read', async () => {
    await open('time-zone', 'Time Zone')
    expect(screen.getByText('How timestamps are shown in this browser.')).toBeInTheDocument()
    await pick('Time Zone', 'UTC')
    expect(useTimezoneStore.getState().mode).toBe('local')
    await press('Save')
    await waitFor(() => expect(useTimezoneStore.getState().mode).toBe('utc'))
    expect(get).not.toHaveBeenCalled()
    expect(put).not.toHaveBeenCalled()
  })
})

describe('Time Zone and page translation', () => {
  it('leaves the Time Zone select and its list to page translation', async () => {
    await open('time-zone', 'Time Zone')
    const select = await screen.findByRole('combobox', { name: 'Time Zone' })
    expect(select).not.toHaveAttribute('translate')
    await userEvent.click(select)
    expect(screen.getByRole('listbox')).not.toHaveAttribute('translate')
  })
})

describe('Secret Masking', () => {
  it('writes only the surface that changed', async () => {
    await open('secret-masking', 'Secret Masking')
    const row = await screen.findByRole('switch', { name: 'Reveal test variables' })
    expect(row).toHaveAccessibleDescription(
      "Show a test's secret variable values in the workbench Variable Manager panel and its watchers.",
    )
    await userEvent.click(row)
    await press('Save')
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    expect(put.mock.calls[0].slice(0, 2)).toEqual(['/settings/secret-masking', { test_variables: true }])
  })

  it('brings the masking of the other screens in line with each read and each save', async () => {
    const saved = { ...MASKING, run_output: true }
    get.mockResolvedValue({ data: saved })
    put.mockResolvedValue({ data: { ...saved, test_variables: true } })
    expect(useMaskingSettingsStore.getState()).toMatchObject({ runOutput: false, testVariables: false })
    await open('secret-masking', 'Secret Masking')
    await screen.findByRole('switch', { name: 'Reveal test variables' })
    expect(useMaskingSettingsStore.getState()).toMatchObject({ runOutput: true, testVariables: false })

    await flip('Reveal test variables')
    expect(useMaskingSettingsStore.getState().testVariables).toBe(false)
    await press('Save')
    await waitFor(() =>
      expect(useMaskingSettingsStore.getState()).toMatchObject({ runOutput: true, testVariables: true }),
    )
  })
})

describe.each([
  ['logging', 'Logging', '/settings/log-level'],
  ['workbench', 'Workbench', '/settings/workbench-defaults'],
  ['secret-masking', 'Secret Masking', '/settings/secret-masking'],
])('the read of the page %s', (page, title, path) => {
  it('shows why it failed and reads again', async () => {
    get.mockImplementation(async (asked: string) => {
      if (asked === path) throw Object.assign(new Error('Config file unreadable'), { status: 500 })
      return { data: SAVED[asked] }
    })
    await open(page, title)
    expect(await screen.findByText(/Config file unreadable/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()
    get.mockImplementation(async (asked: string) => ({ data: SAVED[asked] }))
    await press('Try Again')
    expect(await screen.findByRole('button', { name: 'Save' })).toBeDisabled()
  })
})

describe('the window that applies saved defaults', () => {
  const window = () => screen.findByRole('alertdialog', { name: 'Apply to the Open Test?' })

  async function changeAndSave() {
    await open('workbench', 'Workbench')
    await screen.findByRole('switch', { name: 'Timestamps' })
    await flip('Pause on Errors')
    await press('Save')
    return window()
  }

  beforeEach(() => {
    openTest('Orders')
    useCanvasOptionsStore.getState().setRuntimeOptions({ logLevel: 'WARN', resetStateOnRun: true })
    useCanvasOptionsStore.getState().setDisplayOptions({ fontSize: 16 })
  })

  it('opens before anything is saved, and Cancel saves nothing', async () => {
    const dialog = await changeAndSave()
    expect(put).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(put).not.toHaveBeenCalled()
    expect(screen.getByRole('switch', { name: 'Pause on Errors' })).toBeChecked()
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('Save Only leaves what the open Test set by hand', async () => {
    const dialog = await changeAndSave()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Only' }))
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    expect(readRuntimeOptions()).toMatchObject({ logLevel: 'WARN', resetStateOnRun: true })
    expect(readDisplayOptions().fontSize).toBe(16)
  })

  describe('Save Only, with nothing set by hand', () => {
    beforeEach(() => useCanvasOptionsStore.getState().clear())

    const defaults = () => useWorkbenchDefaultsStore.getState()
    const saveOnly = async (dialog: HTMLElement) =>
      userEvent.click(within(dialog).getByRole('button', { name: 'Save Only' }))

    it('keeps the runtime options the open Test had', async () => {
      await saveOnly(await changeAndSave())
      await waitFor(() => expect(defaults().runtimeOptions.pauseOnErrors).toBe(true))
      await waitFor(() => expect(readRuntimeOptions().pauseOnErrors).toBe(false))
    })

    it('keeps the console options the open Test had', async () => {
      await open('workbench', 'Workbench')
      await screen.findByRole('switch', { name: 'Timestamps' })
      const before = readDisplayOptions()
      expect(before.fontSize).toBe(12)
      await press('Increase text size')
      await press('Save')
      await saveOnly(await window())
      await waitFor(() => expect(defaults().console.fontSize).toBe(13))
      await waitFor(() => expect(readDisplayOptions()).toEqual(before))
    })

    it('keeps the Log Level the open Test had when Run Log Level changes', async () => {
      await open('logging', 'Logging')
      await pick('Run Log Level', 'DEBUG')
      await press('Save')
      await saveOnly(await window())
      await waitFor(() => expect(defaults().runLogLevel).toBe('DEBUG'))
      await waitFor(() => expect(readRuntimeOptions().logLevel).toBe('INFO'))
    })

    it('sends nothing to a run in progress', async () => {
      const running = { session_id: 'session-1', status: 'running' }
      get.mockImplementation(async (path: string) => ({ data: path === '/workbench/session' ? running : SAVED[path] }))
      await saveOnly(await changeAndSave())
      await waitFor(() => expect(defaults().runtimeOptions.pauseOnErrors).toBe(true))
      await waitFor(() => expect(readRuntimeOptions().pauseOnErrors).toBe(false))
      expect(patch).not.toHaveBeenCalled()
    })
  })

  it('Save and Apply puts every option of the open Test on the defaults', async () => {
    const dialog = await changeAndSave()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save and Apply' }))
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(readRuntimeOptions()).toEqual({
        logLevel: 'INFO',
        resetStateOnRun: false,
        pauseOnErrors: true,
        pauseOnFirstBlock: false,
      }),
    )
    expect(readDisplayOptions().fontSize).toBe(12)
  })

  it('applies nothing when the save fails', async () => {
    put.mockRejectedValue(new Error('Disk full'))
    const dialog = await changeAndSave()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save and Apply' }))
    expect(await screen.findByText(/Disk full/)).toBeInTheDocument()
    expect(readRuntimeOptions().logLevel).toBe('WARN')
  })

  it('opens on the Logging page for Run Log Level, not for WAVE Log Level', async () => {
    await open('logging', 'Logging')
    await pick('WAVE Log Level', 'ERROR')
    await press('Save')
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    await pick('Run Log Level', 'DEBUG')
    await press('Save')
    expect(await window()).toBeInTheDocument()
  })

  it('stays away for an empty canvas', async () => {
    act(() => {
      useWorkflowStore.getState().reset()
      useWorkflowStore.getState().clearEditingTest()
    })
    await open('workbench', 'Workbench')
    await screen.findByRole('switch', { name: 'Timestamps' })
    await flip('Pause on Errors')
    await press('Save')
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })
})

describe('the title of the toast when a General page cannot save', () => {
  beforeEach(() => {
    put.mockRejectedValue(new Error('Disk full'))
  })

  async function expectRefusal(title: string) {
    await press('Save')
    const toast = await screen.findByRole('alert')
    expect(within(toast).getByText(title)).toBeInTheDocument()
    expect(within(toast).getByText('Disk full')).toBeInTheDocument()
  }

  it('names the Logging settings', async () => {
    await open('logging', 'Logging')
    await pick('WAVE Log Level', 'WARN')
    await expectRefusal('Could Not Save Logging Settings')
  })

  it('names Secret Masking', async () => {
    await open('secret-masking', 'Secret Masking')
    await screen.findByRole('switch', { name: 'Reveal test variables' })
    await flip('Reveal test variables')
    await expectRefusal('Could Not Save Secret Masking')
  })
})

const MASKING_SWITCHES = [
  'Reveal secrets in run output',
  'Reveal test variables',
  'Reveal global, regression, and suite variables',
  'Unmask plugin credential input fields',
]

/** Holds the page's next call of `request` open until the returned function lets it answer. */
function hold(request: typeof get, answer: object) {
  let release = () => {}
  request.mockReturnValue(
    new Promise((resolve) => {
      release = () => resolve({ data: answer })
    }),
  )
  return () => act(async () => release())
}

describe('Settings > General while a page saves', () => {
  it('disables both level selects of the Logging page until the save ends', async () => {
    const answer = hold(put, { ...LEVELS, level: 'WARN' })
    await open('logging', 'Logging')
    await pick('WAVE Log Level', 'WARN')
    const selects = ['WAVE Log Level', 'Run Log Level'].map((name) => screen.getByRole('combobox', { name }))
    for (const select of selects) expect(select).toBeEnabled()
    await press('Save')
    expect(put).toHaveBeenCalledTimes(1)
    for (const select of selects) expect(select).toBeDisabled()
    await answer()
    for (const select of selects) expect(select).toBeEnabled()
  })

  it('disables the four switches of the Secret Masking page until the save ends', async () => {
    const answer = hold(put, { ...MASKING, test_variables: true })
    await open('secret-masking', 'Secret Masking')
    await screen.findByRole('switch', { name: 'Reveal test variables' })
    await flip('Reveal test variables')
    const switches = MASKING_SWITCHES.map((name) => screen.getByRole('switch', { name }))
    for (const control of switches) expect(control).toBeEnabled()
    await press('Save')
    expect(put).toHaveBeenCalledTimes(1)
    for (const control of switches) expect(control).toBeDisabled()
    await answer()
    for (const control of switches) expect(control).toBeEnabled()
  })
})

describe('Settings > General while a page is read for the first time', () => {
  /** Skeleton blocks per row of the page's one busy placeholder group. */
  function placeholderRows(testId: string) {
    const groups = screen.getByTestId(testId).querySelectorAll('[aria-busy="true"]')
    expect(groups).toHaveLength(1)
    return Array.from(groups[0].children, (row) => row.querySelectorAll('.skeleton').length)
  }

  function expectNoControls() {
    for (const role of ['combobox', 'switch']) expect(screen.queryByRole(role)).not.toBeInTheDocument()
    for (const name of ['Cancel', 'Save']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
  }

  it('shows one busy placeholder row per level on the Logging page', async () => {
    const answer = hold(get, LEVELS)
    await open('logging', 'Logging')
    expect(placeholderRows('general-logging-tab')).toEqual([3, 3])
    expectNoControls()
    await answer()
    expect(screen.getAllByRole('combobox')).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument()
  })

  it('shows one busy placeholder row per switch on the Secret Masking page', async () => {
    const answer = hold(get, MASKING)
    await open('secret-masking', 'Secret Masking')
    expect(placeholderRows('general-secret-masking-tab')).toEqual([3, 3, 3, 3])
    expectNoControls()
    await answer()
    expect(screen.getAllByRole('switch')).toHaveLength(4)
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument()
  })
})
