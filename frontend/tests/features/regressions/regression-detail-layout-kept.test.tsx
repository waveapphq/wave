// The Regression page: sidebar, columns and entries per page kept for the browser session (REQ-5.2.1.50).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ToastProvider } from '@/components/ui/toast'
import type { RegressionDetail, RegressionSuiteEntry } from '@/features/regressions/api/types'
import { renderAt } from '../../utils/address-router'
import { columnShown, pageSizePicker, pickPageSize, rowsShown, toggleColumn } from '../../utils/table-layout'

vi.mock('@/features/regressions/api/crud', () => ({
  fetchRegressionDetail: vi.fn(),
  fetchRegressionsTags: vi.fn(),
  updateRegression: vi.fn(),
  deleteRegression: vi.fn(),
  fetchRegressionSuitesWithTests: vi.fn().mockResolvedValue([]),
}))

vi.mock('@/features/suites/api/crud', () => ({
  fetchSuites: vi.fn().mockResolvedValue({ data: [], total: 0, page: 1, perPage: 25 }),
  fetchSuitesTags: vi.fn().mockResolvedValue([]),
}))

vi.mock('@/features/regressions/api/export-import', () => ({
  exportRegression: vi.fn(),
}))

vi.mock('@/hooks/use-environments', () => ({
  useEnvironments: () => ({
    environments: [{ id: 'env-1', name: 'Development' }],
    readLatest: async () => [{ id: 'env-1', name: 'Development' }],
    loading: false,
    error: null,
  }),
}))

vi.mock('@/features/executions/api/executions', () => ({
  startExecution: vi.fn(),
  checkExecution: vi.fn(async () => undefined),
  fetchRunInProgress: vi.fn(async () => false),
}))

import { RegressionDetailPage } from '@/features/regressions/container/regression-detail-page'
import { fetchRegressionDetail, fetchRegressionsTags } from '@/features/regressions/api/crud'

const SUITES: RegressionSuiteEntry[] = Array.from({ length: 30 }, (_, index) => ({
  id: `suite-${index + 1}`,
  name: `Auth Suite ${index + 1}`,
  description: 'Authentication tests',
  status: 'passed',
  lastRun: '2026-03-15T12:00:00Z',
  tags: ['auth'],
  testsCount: 5,
  avgDuration: 1,
  createdAt: '2026-03-01T00:00:00Z',
  updatedAt: '2026-03-15T12:00:00Z',
}))

function regression(id: string): RegressionDetail {
  return {
    id,
    name: `Regression ${id}`,
    description: 'Smoke tests',
    createdAt: '2026-03-01T00:00:00Z',
    updatedAt: '2026-03-15T12:00:00Z',
    suiteIds: SUITES.map((suite) => suite.id),
    suitesCount: SUITES.length,
    testsCount: 150,
    status: 'passed',
    lastRun: '2026-03-15T12:00:00Z',
    tags: ['smoke'],
    variables: {},
  }
}

async function openRegression(id: string) {
  vi.mocked(fetchRegressionDetail).mockResolvedValue({ regression: regression(id), suites: SUITES })
  const view = renderAt(<RegressionDetailPage />, '/regressions/:regressionId', [`/regressions/${id}`], (router) => (
    <ToastProvider>{router}</ToastProvider>
  ))
  await screen.findByText('Auth Suite 1')
  return view
}

describe('RegressionDetailPage - layout kept', () => {
  beforeEach(() => {
    vi.mocked(fetchRegressionsTags).mockResolvedValue(['smoke'])
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('the sidebar comes back closed in every Regression, and open once opened', async () => {
    const user = userEvent.setup()
    const first = await openRegression('reg-1')
    await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument()
    first.unmount()

    const second = await openRegression('reg-2')
    await user.click(screen.getByRole('button', { name: 'Expand sidebar' }))
    second.unmount()

    await openRegression('reg-1')
    expect(screen.getByRole('button', { name: 'Collapse sidebar' })).toBeInTheDocument()
  })

  it('the columns come back as picked in every Regression', async () => {
    const user = userEvent.setup()
    const first = await openRegression('reg-1')
    expect(columnShown('Last Run')).toBe(true)
    await toggleColumn(user, 'Last Run')
    expect(columnShown('Last Run')).toBe(false)
    first.unmount()

    const second = await openRegression('reg-2')
    expect(columnShown('Last Run')).toBe(false)
    expect(columnShown('Status')).toBe(true)
    await toggleColumn(user, 'Last Run')
    second.unmount()

    await openRegression('reg-1')
    expect(columnShown('Last Run')).toBe(true)
  })

  it('the entries per page come back as picked in every Regression', async () => {
    const first = await openRegression('reg-1')
    expect(rowsShown()).toBe(25)
    await pickPageSize(10)
    expect(rowsShown()).toBe(10)
    first.unmount()

    await openRegression('reg-2')
    expect(rowsShown()).toBe(10)
    expect(pageSizePicker()).toHaveTextContent('10')
  })
})
