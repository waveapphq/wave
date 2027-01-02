import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import App from '../src/app/App'
import '@/features/dashboard/container/container'
import * as admin from '@/features/settings/api/admin'
import { fetchMaskingSettings } from '@/features/settings/api/admin'
import { fetchHostKeyPolicy } from '@/features/settings/api/ssh-hosts'
import { useSshHostPolicyStore } from '@/stores/ssh-host-policy-store'
import { startWorkbenchDefaultsHydration, useWorkbenchDefaultsStore } from '@/stores/workbench-defaults-store'
import { useMaskingSettingsStore } from '@/stores/masking-settings-store'
import { _resetConnectionMonitor, reportSuccess, useConnectionMonitor } from '@/services/connection-monitor'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'

// App hydrates the system secret-reveal flags on init; keep the settings API
// mocked so no real fetch fires (test isolation).
vi.mock('@/features/settings/api/admin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/settings/api/admin')>()),
  fetchMaskingSettings: vi.fn().mockResolvedValue({
    run_output: false,
    test_variables: false,
    shared_variables: false,
  }),
  setMaskingSettings: vi.fn(),
  fetchLogLevel: vi.fn(async () => ({ level: 'INFO', run_level: 'INFO' })),
  fetchWorkbenchDefaults: vi.fn(async () => ({
    runtime_options: { reset_state_on_run: false, pause_on_errors: false, pause_on_first_block: false },
    console: { timestamps: true, level: true, source: true, system_logs: true, text_size: 12 },
  })),
}))

// The dashboard is the start page; its read stays pending so no real fetch fires.
vi.mock('@/features/dashboard/api/dashboard', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/dashboard/api/dashboard')>()),
  fetchDashboard: vi.fn(() => new Promise(() => {})),
}))

const sshHostPolicy = vi.hoisted(() => ({
  startSshHostPolicyHydration: vi.fn<(report: (reason: string) => void) => void>(),
}))

// The policy read the real hydration makes; only the reconnection tests let it run.
vi.mock('@/features/settings/api/ssh-hosts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/settings/api/ssh-hosts')>()),
  fetchHostKeyPolicy: vi.fn(),
}))

// App hydrates the SSH host key policy on init; only the start function is replaced.
vi.mock('@/stores/ssh-host-policy-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/stores/ssh-host-policy-store')>()),
  startSshHostPolicyHydration: sshHostPolicy.startSshHostPolicyHydration,
}))

// The real start runs, so its read goes through the mocked settings API; a test can make it report instead.
vi.mock('@/stores/workbench-defaults-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/workbench-defaults-store')>()
  return { ...actual, startWorkbenchDefaultsHydration: vi.fn(actual.startWorkbenchDefaultsHydration) }
})

describe('App', () => {
  beforeEach(() => {
    sshHostPolicy.startSshHostPolicyHydration.mockReset()
  })

  it('renders the application with sidebar and breadcrumb navigation', async () => {
    // Breadcrumb is hidden on list pages (dashboard, /tests, etc.)
    // Use detail page where breadcrumb is visible
    const { routeConfig } = await import('../src/app/router')
    const router = createMemoryRouter(routeConfig, {
      initialEntries: ['/tests/test-123'],
    })

    render(<RouterProvider router={router} />)
    await waitFor(() => {
      // Breadcrumb provides navigation role on detail pages
      const navElements = screen.getAllByRole('navigation')
      expect(navElements.length).toBeGreaterThan(0)
    })
  })

  it('renders WAVE branding in sidebar header', async () => {
    render(<App />)
    await waitFor(() => {
      // Multiple WAVE elements may exist (sidebar + mobile header)
      const waveElements = screen.getAllByText('WAVE')
      expect(waveElements.length).toBeGreaterThan(0)
    })
  })

  it('reports a genuine masking hydrate failure in a toast', async () => {
    vi.mocked(fetchMaskingSettings).mockRejectedValueOnce(new Error('Masking store unreachable'))

    render(<App />)

    expect(await screen.findByText('Could Not Load Masking Settings')).toBeInTheDocument()
    expect(screen.getByText('Masking store unreachable')).toBeInTheDocument()
  })

  it('stays silent when the admin API answers that it is not enabled', async () => {
    vi.mocked(fetchMaskingSettings).mockRejectedValueOnce(
      new Error('Admin API is not enabled on this server')
    )

    render(<App />)

    await waitFor(() => {
      expect(screen.getAllByText('WAVE').length).toBeGreaterThan(0)
    })
    expect(screen.queryByText('Could Not Load Masking Settings')).not.toBeInTheDocument()
  })

  it('starts the SSH host key policy hydration once, beside the masking hydration', async () => {
    render(<App />)

    await waitFor(() => {
      expect(screen.getAllByText('WAVE').length).toBeGreaterThan(0)
    })
    expect(sshHostPolicy.startSshHostPolicyHydration).toHaveBeenCalledExactlyOnceWith(expect.any(Function))
    expect(fetchMaskingSettings).toHaveBeenCalled()
  })

  it('reads the Workbench defaults and Run Log Level at startup', async () => {
    render(<App />)

    await waitFor(() => expect(fetchMaskingSettings).toHaveBeenCalled())
    expect(admin.fetchLogLevel).toHaveBeenCalledTimes(1)
    expect(admin.fetchWorkbenchDefaults).toHaveBeenCalledTimes(1)
  })

  it('reports a host key policy hydrate failure in a toast with its reason', async () => {
    sshHostPolicy.startSshHostPolicyHydration.mockImplementationOnce((report) => {
      report('Host key policy store unreachable')
    })

    render(<App />)

    expect(await screen.findByText('Could Not Load Host Key Policy')).toBeInTheDocument()
    expect(screen.getByText('Host key policy store unreachable')).toBeInTheDocument()
  })

  it('reports a failed read of the Workbench defaults in a toast with its reason', async () => {
    vi.mocked(admin.fetchWorkbenchDefaults).mockRejectedValueOnce(new Error('Config file unreadable'))

    render(<App />)

    expect(await screen.findByText('Could Not Load Workbench Defaults')).toBeInTheDocument()
    expect(screen.getByText('Config file unreadable')).toBeInTheDocument()
    useWorkbenchDefaultsStore.setState({ loadError: undefined, hydrated: false })
  })

  it('shows the reason the Workbench defaults hydration reports', async () => {
    vi.mocked(startWorkbenchDefaultsHydration).mockImplementationOnce((report) => {
      report('Workbench defaults store unreachable')
    })

    render(<App />)

    const title = await screen.findByText('Could Not Load Workbench Defaults')
    expect(title.closest('[role="alert"]')).toHaveTextContent('Workbench defaults store unreachable')
  })

  it('shows no host key policy toast while the hydration reports nothing', async () => {
    render(<App />)

    await waitFor(() => {
      expect(screen.getAllByText('WAVE').length).toBeGreaterThan(0)
    })
    expect(screen.queryByText('Could Not Load Host Key Policy')).not.toBeInTheDocument()
  })

  it('lets the page close with no question while nothing is unsaved', async () => {
    useWorkflowStore.getState().reset()
    render(<App />)
    await waitFor(() => {
      expect(screen.getAllByText('WAVE').length).toBeGreaterThan(0)
    })
    expect(useWorkflowStore.getState().isDirty).toBe(false)

    const clean = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(clean)
    expect(clean.defaultPrevented).toBe(false)
  })

  it('asks before the page closes with unsaved changes and stops once unmounted', () => {
    useWorkflowStore.getState().reset()
    const { unmount } = render(<App />)
    act(() => {
      useWorkflowStore.setState({ isDirty: true })
    })

    const whileDirty = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(whileDirty)
    expect(whileDirty.defaultPrevented).toBe(true)

    unmount()

    const afterUnmount = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(afterUnmount)
    expect(afterUnmount.defaultPrevented).toBe(false)
    useWorkflowStore.getState().reset()
  })

  it('asks before the page closes while only a config sheet holds unsaved edits', async () => {
    useWorkflowStore.getState().reset()
    const { unmount } = render(<App />)
    await waitFor(() => {
      expect(screen.getAllByText('WAVE').length).toBeGreaterThan(0)
    })
    act(() => {
      useWorkflowStore.setState({ dirtyConfigNodeIds: ['node-1'] })
    })
    expect(useWorkflowStore.getState().isDirty).toBe(false)

    const sheetDirty = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(sheetDirty)
    expect(sheetDirty.defaultPrevented).toBe(true)

    unmount()
    useWorkflowStore.getState().reset()
  })
})

describe('App - the host key policy after a failed read at start (REQ-4.5.14)', () => {
  const STRICT = { lock_trusted_hosts: true, default_block_action: 'strict' } as const

  /** The connection to WAVE drops and comes back, as the connection monitor sees it. */
  function reconnect() {
    act(() => {
      useConnectionMonitor.setState({ status: 'offline' })
      reportSuccess()
    })
  }

  beforeEach(async () => {
    const actual = await vi.importActual<typeof import('@/stores/ssh-host-policy-store')>('@/stores/ssh-host-policy-store')
    sshHostPolicy.startSshHostPolicyHydration.mockReset()
    sshHostPolicy.startSshHostPolicyHydration.mockImplementation(actual.startSshHostPolicyHydration)
    vi.mocked(fetchHostKeyPolicy).mockReset()
    _resetConnectionMonitor()
    useSshHostPolicyStore.setState({ defaultBlockAction: 'disabled', locked: false, loadError: undefined })
  })

  afterEach(() => {
    // Unmount first, so the resets below render nothing outside act.
    cleanup()
    _resetConnectionMonitor()
    useSshHostPolicyStore.setState({ defaultBlockAction: 'disabled', locked: false, loadError: undefined })
  })

  it('reads the policy again once the connection comes back, and the store takes it', async () => {
    vi.mocked(fetchHostKeyPolicy)
      .mockRejectedValueOnce(new Error('Service Unavailable'))
      .mockResolvedValueOnce(STRICT)
    render(<App />)
    expect(await screen.findByText('Could Not Load Host Key Policy')).toBeInTheDocument()
    expect(useSshHostPolicyStore.getState().loadError).toBe('Service Unavailable')
    expect(useSshHostPolicyStore.getState().defaultBlockAction).toBe('disabled')

    reconnect()

    await waitFor(() => expect(fetchHostKeyPolicy).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(useSshHostPolicyStore.getState().defaultBlockAction).toBe('strict'))
    expect(useSshHostPolicyStore.getState().locked).toBe(true)
    expect(useSshHostPolicyStore.getState().loadError).toBeUndefined()
  })

  it('keeps reading on each reconnection until a read succeeds, then stops', async () => {
    vi.mocked(fetchHostKeyPolicy)
      .mockRejectedValueOnce(new Error('Service Unavailable'))
      .mockRejectedValueOnce(new Error('Service Unavailable'))
      .mockResolvedValueOnce(STRICT)
    render(<App />)
    await waitFor(() => expect(useSshHostPolicyStore.getState().loadError).toBe('Service Unavailable'))

    reconnect()
    await waitFor(() => expect(fetchHostKeyPolicy).toHaveBeenCalledTimes(2))
    await act(async () => {
      await Promise.resolve()
    })
    expect(useSshHostPolicyStore.getState().defaultBlockAction).toBe('disabled')
    reconnect()
    await waitFor(() => expect(useSshHostPolicyStore.getState().defaultBlockAction).toBe('strict'))
    reconnect()
    await act(async () => {
      await Promise.resolve()
    })

    expect(fetchHostKeyPolicy).toHaveBeenCalledTimes(3)
  })

  it('reads nothing on a reconnection after a read that succeeded', async () => {
    vi.mocked(fetchHostKeyPolicy).mockResolvedValue(STRICT)
    render(<App />)
    await waitFor(() => expect(useSshHostPolicyStore.getState().defaultBlockAction).toBe('strict'))

    reconnect()
    await act(async () => {
      await Promise.resolve()
    })

    expect(fetchHostKeyPolicy).toHaveBeenCalledTimes(1)
  })
})

describe('App - the masking settings after a failed read at start (REQ-3.1.3.17)', () => {
  const REVEAL = {
    run_output: true,
    test_variables: true,
    shared_variables: false,
    credential_inputs: false,
  }
  const MASKED_STATE = {
    runOutput: false,
    testVariables: false,
    sharedVariables: false,
    credentialInputs: false,
    hydrated: false,
    loadError: undefined,
  }

  /** The connection to WAVE drops and comes back, as the connection monitor sees it. */
  function reconnect() {
    act(() => {
      useConnectionMonitor.setState({ status: 'offline' })
      reportSuccess()
    })
  }

  beforeEach(() => {
    sshHostPolicy.startSshHostPolicyHydration.mockReset()
    vi.mocked(fetchMaskingSettings).mockReset()
    _resetConnectionMonitor()
    useMaskingSettingsStore.setState(MASKED_STATE)
  })

  afterEach(() => {
    cleanup()
    _resetConnectionMonitor()
    useMaskingSettingsStore.setState(MASKED_STATE)
  })

  it('reads the masking settings again once the connection comes back, and the store takes them', async () => {
    vi.mocked(fetchMaskingSettings)
      .mockRejectedValueOnce(new Error('Service Unavailable'))
      .mockResolvedValueOnce(REVEAL)
    render(<App />)
    expect(await screen.findByText('Could Not Load Masking Settings')).toBeInTheDocument()
    expect(useMaskingSettingsStore.getState().loadError).toBe('Service Unavailable')
    expect(useMaskingSettingsStore.getState().runOutput).toBe(false)

    reconnect()

    await waitFor(() => expect(fetchMaskingSettings).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(useMaskingSettingsStore.getState().runOutput).toBe(true))
    expect(useMaskingSettingsStore.getState().testVariables).toBe(true)
    expect(useMaskingSettingsStore.getState().loadError).toBeUndefined()
  })

  it('keeps reading on each reconnection until a read succeeds, then stops', async () => {
    vi.mocked(fetchMaskingSettings)
      .mockRejectedValueOnce(new Error('Service Unavailable'))
      .mockRejectedValueOnce(new Error('Service Unavailable'))
      .mockResolvedValueOnce(REVEAL)
    render(<App />)
    await waitFor(() => expect(useMaskingSettingsStore.getState().loadError).toBe('Service Unavailable'))

    reconnect()
    await waitFor(() => expect(fetchMaskingSettings).toHaveBeenCalledTimes(2))
    await act(async () => {
      await Promise.resolve()
    })
    expect(useMaskingSettingsStore.getState().runOutput).toBe(false)
    reconnect()
    await waitFor(() => expect(useMaskingSettingsStore.getState().runOutput).toBe(true))
    reconnect()
    await act(async () => {
      await Promise.resolve()
    })

    expect(fetchMaskingSettings).toHaveBeenCalledTimes(3)
  })

  it('reads nothing on a reconnection after a read that succeeded', async () => {
    vi.mocked(fetchMaskingSettings).mockResolvedValue(REVEAL)
    render(<App />)
    await waitFor(() => expect(useMaskingSettingsStore.getState().runOutput).toBe(true))

    reconnect()
    await act(async () => {
      await Promise.resolve()
    })

    expect(fetchMaskingSettings).toHaveBeenCalledTimes(1)
  })
})
