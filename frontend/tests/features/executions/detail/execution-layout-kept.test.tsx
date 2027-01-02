// The run page: its Console, Execution Info and Tags & Description kept for the browser session (REQ-5.2.1.50).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ToastProvider } from '@/components/ui/toast'
import { fetchExecution } from '@/features/executions/api/executions'
import { ExecutionDetailPage } from '@/features/executions/detail/execution-detail-page'
import { WorkbenchShell } from '@/features/workbench/common/shell'
import { installPanelLayout, type PanelLayout } from '../../../utils/panel-layout'

vi.mock('@/features/executions/api/executions', () => ({
  fetchExecution: vi.fn(),
  stopExecution: vi.fn(),
  deleteExecution: vi.fn(),
  startExecution: vi.fn(),
  checkExecution: vi.fn(async () => undefined),
  fetchRunInProgress: vi.fn(async () => false),
  transformApiExecution: (x: Record<string, unknown>) => x,
}))

vi.mock('@/features/executions/api/export', () => ({
  exportExecution: vi.fn(),
  downloadExecutionExport: vi.fn(),
  exportExecutions: vi.fn(),
}))

vi.mock('@/hooks/use-environments', () => ({
  useEnvironments: () => ({
    environments: [{ id: 'env-1', name: 'Default' }],
    readLatest: async () => [{ id: 'env-1', name: 'Default' }],
    loading: false,
    error: null,
    refetch: vi.fn(),
  }),
}))

vi.mock('@/features/workbench/common/console/console-panel', () => ({
  ConsolePanel: ({
    collapsed,
    onCollapsedChange,
  }: {
    collapsed?: boolean
    onCollapsedChange?: (collapsed: boolean) => void
  }) => (
    <button type="button" onClick={() => onCollapsedChange?.(!collapsed)}>
      Console {collapsed ? 'collapsed' : 'open'}
    </button>
  ),
}))

const PAGE_HEIGHT = 1000
let layout: PanelLayout

async function openRun(id: string) {
  vi.mocked(fetchExecution).mockResolvedValue({
    success: true,
    data: {
      id,
      name: `Run ${id}`,
      entity_type: 'suite',
      entity_id: 'suite-1',
      environment_id: 'env-1',
      status: 'passed',
      counts: { total: 1, passed: 1, failed: 0, pending: 0, skipped: 0 },
      started_at: '2026-04-15T10:00:00Z',
      ended_at: '2026-04-15T10:01:00Z',
      duration: 60,
      triggered_by: 'wparker',
      tags: ['nightly'],
      description: 'Nightly run',
      tests: [{ id: 't1', name: 'Login', status: 'passed', duration: 1.2 }],
    } as never,
  })
  render(
    <ToastProvider>
      <MemoryRouter initialEntries={[`/executions/${id}`]}>
        <Routes>
          <Route path="/executions/:executionId" element={<ExecutionDetailPage />} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  )
  await screen.findByRole('button', { name: /^Console/ })
  await layout.settle()
}

const consoleButton = () => screen.getByRole('button', { name: /^Console/ })
const shownHeight = () => Math.round(consoleButton().offsetHeight)
const resizeHandle = () => document.getElementById('execution-console-resize-handle')!

async function toggleConsole() {
  act(() => consoleButton().click())
  await layout.settle()
}

beforeEach(() => {
  layout = installPanelLayout({ width: 1280, height: PAGE_HEIGHT })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Run page Console kept', () => {
  it('starts open at 30% and, collapsed before any drag, opens at 30% again', async () => {
    await openRun('run-1')
    const start = shownHeight()
    expect(Math.abs(start - 0.3 * PAGE_HEIGHT)).toBeLessThanOrEqual(1)
    await toggleConsole()
    expect(shownHeight()).toBe(48)

    await toggleConsole()

    expect(Math.abs(shownHeight() - start)).toBeLessThanOrEqual(1)
  })

  it('comes back at the height last dragged, in every run, and opens at it after a collapse', async () => {
    await openRun('run-1')
    await layout.drag(resizeHandle(), { y: shownHeight() - 420 })
    expect(shownHeight()).toBe(420)
    cleanup()

    await openRun('run-2')
    expect(shownHeight()).toBe(420)

    await toggleConsole()
    cleanup()
    await openRun('run-1')
    expect(screen.getByRole('button', { name: 'Console collapsed' })).toBeInTheDocument()
    expect(shownHeight()).toBe(48)
    await toggleConsole()
    expect(shownHeight()).toBe(420)
  })

  it('is kept apart from the Workbench Console', async () => {
    await openRun('run-1')
    await toggleConsole()
    cleanup()
    await openRun('run-1')
    expect(screen.getByRole('button', { name: 'Console collapsed' })).toBeInTheDocument()
    await toggleConsole()
    cleanup()

    render(
      <WorkbenchShell
        actionBar={null}
        breadcrumbBar={null}
        palette={null}
        canvas={null}
        renderConsole={({ collapsed }) => <p>Workbench Console {collapsed ? 'collapsed' : 'open'}</p>}
        renderVariableManager={() => null}
      />,
    )
    await layout.settle()
    expect(screen.getByText('Workbench Console collapsed')).toBeInTheDocument()
  })
})

describe('Run page sections kept', () => {
  it.each([
    ['Execution Info', 'Tags & Description'],
    ['Tags & Description', 'Execution Info'],
  ])('%s comes back closed in every run, for itself only', async (title, other) => {
    const user = userEvent.setup()
    const section = (name: string) => screen.getByRole('button', { name })
    await openRun('run-1')
    expect(section(title)).toHaveAttribute('aria-expanded', 'true')
    await user.click(section(title))
    expect(section(title)).toHaveAttribute('aria-expanded', 'false')
    cleanup()

    await openRun('run-2')
    expect(section(title)).toHaveAttribute('aria-expanded', 'false')
    expect(section(other)).toHaveAttribute('aria-expanded', 'true')
  })
})
