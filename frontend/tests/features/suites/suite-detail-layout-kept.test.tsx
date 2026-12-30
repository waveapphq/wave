// The Suite page: sidebar, columns and entries per page kept for the browser session (REQ-5.2.1.50).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ToastProvider } from '@/components/ui/toast'
import type { SuiteDetail, SuiteTestEntry } from '@/features/suites/api/types'
import { renderAt } from '../../utils/address-router'
import { columnShown, pageSizePicker, pickPageSize, rowsShown, toggleColumn } from '../../utils/table-layout'

vi.mock('@/features/suites/api/crud', () => ({
  fetchSuiteDetail: vi.fn(),
  fetchSuitesTags: vi.fn(),
  fetchSuiteTests: vi.fn().mockResolvedValue([]),
  updateSuite: vi.fn(),
  deleteSuite: vi.fn(),
}))

vi.mock('@/features/tests/api/crud', () => ({
  fetchTests: vi.fn(),
  fetchTestsTags: vi.fn(),
  transformApiTest: vi.fn(),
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

vi.mock('@/features/regressions/api/crud', () => ({
  fetchRegressionDetail: vi
    .fn()
    .mockResolvedValue({ regression: { id: 'reg-9', name: 'Nightly' } }),
}))

import { SuiteDetailPage } from '@/features/suites/container/suite-detail-page'
import { fetchSuiteDetail, fetchSuitesTags } from '@/features/suites/api/crud'

const TESTS: SuiteTestEntry[] = Array.from({ length: 30 }, (_, index) => ({
  id: `t${index + 1}`,
  name: `Login Test ${index + 1}`,
  status: 'passed',
  lastRun: '2026-03-02T12:00:00Z',
  tags: ['smoke'],
  createdAt: '2026-03-01T00:00:00Z',
  updatedAt: '2026-03-02T00:00:00Z',
}))

function suite(id: string): SuiteDetail {
  return {
    id,
    name: `Suite ${id}`,
    description: 'A description',
    version: '1.0.0',
    createdAt: '2026-03-01T00:00:00Z',
    updatedAt: '2026-03-02T00:00:00Z',
    testIds: TESTS.map((test) => test.id),
    testsCount: TESTS.length,
    status: 'passed',
    lastRun: '2026-03-02T12:00:00Z',
    tags: ['smoke'],
    variables: {},
  }
}

async function openSuite(id: string) {
  vi.mocked(fetchSuiteDetail).mockResolvedValue({ suite: suite(id), tests: TESTS })
  const view = renderAt(<SuiteDetailPage />, '/suites/:suiteId', [`/suites/${id}`], (router) => (
    <ToastProvider>{router}</ToastProvider>
  ))
  await screen.findByText('Login Test 1')
  return view
}

describe('SuiteDetailPage - layout kept', () => {
  beforeEach(() => {
    vi.mocked(fetchSuitesTags).mockResolvedValue(['smoke'])
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('the sidebar comes back closed in every Suite, and open once opened', async () => {
    const user = userEvent.setup()
    const first = await openSuite('suite-1')
    await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument()
    first.unmount()

    const second = await openSuite('suite-2')
    await user.click(screen.getByRole('button', { name: 'Expand sidebar' }))
    second.unmount()

    await openSuite('suite-1')
    expect(screen.getByRole('button', { name: 'Collapse sidebar' })).toBeInTheDocument()
  })

  it('the columns come back as picked in every Suite', async () => {
    const user = userEvent.setup()
    const first = await openSuite('suite-1')
    expect(columnShown('Last Run')).toBe(true)
    await toggleColumn(user, 'Last Run')
    expect(columnShown('Last Run')).toBe(false)
    first.unmount()

    const second = await openSuite('suite-2')
    expect(columnShown('Last Run')).toBe(false)
    expect(columnShown('Status')).toBe(true)
    await toggleColumn(user, 'Last Run')
    second.unmount()

    await openSuite('suite-1')
    expect(columnShown('Last Run')).toBe(true)
  })

  it('the entries per page come back as picked in every Suite', async () => {
    const first = await openSuite('suite-1')
    expect(rowsShown()).toBe(25)
    await pickPageSize(10)
    expect(rowsShown()).toBe(10)
    first.unmount()

    await openSuite('suite-2')
    expect(rowsShown()).toBe(10)
    expect(pageSizePicker()).toHaveTextContent('10')
  })
})
