// The run tables: opened Suites, columns and entries per page kept, and the search of a Regression run (REQ-5.2.1.40, REQ-5.2.1.50).

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { RegressionExecutionTable } from '@/features/executions/detail/regression-execution-table'
import { SuiteExecutionTable } from '@/features/executions/detail/suite-execution-table'
import type { ExecutionSuiteRow, ExecutionTestRow } from '@/features/executions/detail/_shared'
import { columnShown, pickPageSize, rowsShown, toggleColumn } from '../../../utils/table-layout'

vi.mock('@/features/executions/api/export', () => ({ downloadExecutionExport: vi.fn() }))
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ error: vi.fn() }) }))

function test(id: string, name: string): ExecutionTestRow {
  return { id, name, status: 'passed', duration: 1, run_id: `run-${id}` }
}

const SUITES: ExecutionSuiteRow[] = [
  { id: 's1', name: 'Auth Suite', status: 'passed', duration: 3, tests: [test('t1', 'Login'), test('t2', 'Logout')] },
  { id: 's2', name: 'Shop Suite', status: 'passed', duration: 3, tests: [test('t3', 'Checkout'), test('t4', 'Pay')] },
  { id: 's3', name: 'Mail Suite', status: 'passed', duration: 3, tests: [test('t5', 'Send')] },
]

const MANY_SUITES: ExecutionSuiteRow[] = Array.from({ length: 30 }, (_, index) => ({
  id: `m${index}`,
  name: `Suite ${index}`,
  status: 'passed',
  duration: 1,
  tests: [test(`mt${index}`, `Test ${index}`)],
}))

const MANY_TESTS = Array.from({ length: 30 }, (_, index) => test(`t${index}`, `Test ${index}`))

function openRegressionRun(executionId: string, suites = SUITES) {
  cleanup()
  render(
    <MemoryRouter>
      <RegressionExecutionTable executionId={executionId} suites={suites} />
    </MemoryRouter>,
  )
}

function openSuiteRun(executionId: string, tests = MANY_TESTS) {
  cleanup()
  render(
    <MemoryRouter>
      <SuiteExecutionTable executionId={executionId} tests={tests} />
    </MemoryRouter>,
  )
}

const toggleOf = (suite: string, state: 'Expand' | 'Collapse') =>
  screen.getByRole('button', { name: `${state} ${suite}` })
const searchBox = () => screen.getByRole('searchbox')

afterEach(cleanup)

describe('RegressionExecutionTable - opened Suites kept', () => {
  it('a Suite comes back open in its own run, and closed in another one', async () => {
    const user = userEvent.setup()
    openRegressionRun('exec-1')
    expect(screen.queryByText('Login')).not.toBeInTheDocument()
    await user.click(toggleOf('Auth Suite', 'Expand'))
    expect(screen.getByText('Login')).toBeInTheDocument()

    openRegressionRun('exec-1')
    expect(screen.getByText('Login')).toBeInTheDocument()
    expect(toggleOf('Shop Suite', 'Expand')).toBeInTheDocument()

    openRegressionRun('exec-2')
    expect(toggleOf('Auth Suite', 'Expand')).toBeInTheDocument()

    openRegressionRun('exec-1')
    await user.click(toggleOf('Auth Suite', 'Collapse'))
    openRegressionRun('exec-1')
    expect(toggleOf('Auth Suite', 'Expand')).toBeInTheDocument()
  })
})

describe('RegressionExecutionTable - search', () => {
  it('opens the Suite of a matching Test; clearing puts every Suite back as it was', async () => {
    const user = userEvent.setup()
    openRegressionRun('exec-1')
    await user.click(toggleOf('Shop Suite', 'Expand'))
    expect(screen.getByText('Checkout')).toBeInTheDocument()

    await user.type(searchBox(), 'Login')
    expect(await screen.findByText('Login')).toBeInTheDocument()
    expect(screen.queryByText('Logout')).not.toBeInTheDocument()
    expect(screen.queryByText('Shop Suite')).not.toBeInTheDocument()

    await user.clear(searchBox())
    await waitFor(() => expect(screen.getByText('Mail Suite')).toBeInTheDocument())
    expect(screen.queryByText('Login')).not.toBeInTheDocument()
    expect(screen.getByText('Checkout')).toBeInTheDocument()
    expect(toggleOf('Mail Suite', 'Expand')).toBeInTheDocument()

    // The search opened the Suite for the result only: a return finds it closed.
    openRegressionRun('exec-1')
    expect(toggleOf('Auth Suite', 'Expand')).toBeInTheDocument()
    expect(toggleOf('Shop Suite', 'Collapse')).toBeInTheDocument()
  })
})

describe('RegressionExecutionTable - a Suite closed in a search result', () => {
  it('closes for that search only; clearing brings the Suites back as they were', async () => {
    const user = userEvent.setup()
    openRegressionRun('exec-1')
    await user.click(toggleOf('Shop Suite', 'Expand'))

    // "o" is in a Test of each of the first two Suites, and in none of Mail Suite.
    await user.type(searchBox(), 'o')
    expect(await screen.findByText('Login')).toBeInTheDocument()
    expect(screen.getByText('Checkout')).toBeInTheDocument()

    await user.click(toggleOf('Auth Suite', 'Collapse'))
    expect(screen.queryByText('Login')).not.toBeInTheDocument()
    await user.click(toggleOf('Shop Suite', 'Collapse'))
    expect(screen.queryByText('Checkout')).not.toBeInTheDocument()
    await user.click(toggleOf('Auth Suite', 'Expand'))
    expect(screen.getByText('Login')).toBeInTheDocument()
    expect(toggleOf('Shop Suite', 'Expand')).toBeInTheDocument()

    await user.clear(searchBox())
    expect(await screen.findByText('Mail Suite')).toBeInTheDocument()
    expect(toggleOf('Auth Suite', 'Expand')).toBeInTheDocument()
    expect(toggleOf('Shop Suite', 'Collapse')).toBeInTheDocument()
    expect(screen.getByText('Checkout')).toBeInTheDocument()
  })
})

describe('SuiteExecutionTable - search', () => {
  it('shows the matching Tests of any status when no status is chosen', async () => {
    const user = userEvent.setup()
    openSuiteRun('exec-1', [
      test('t1', 'Login'),
      { ...test('t2', 'Login by token'), status: 'excluded' },
      test('t3', 'Checkout'),
    ])
    expect(screen.queryByText('Login by token')).not.toBeInTheDocument()

    await user.click(screen.getByTestId('filter-status'))
    for (const status of ['Passed', 'Failed', 'Running', 'Pending', 'Skipped', 'Stopped']) {
      await user.click(screen.getByRole('option', { name: status }))
    }
    await user.keyboard('{Escape}')
    await user.type(searchBox(), 'Login')

    await waitFor(() => expect(screen.queryByText('Checkout')).not.toBeInTheDocument())
    expect(screen.getByText('Login')).toBeInTheDocument()
    expect(screen.getByText('Login by token')).toBeInTheDocument()
  })
})

describe('Run tables - columns and entries per page kept', () => {
  const tables = [
    { name: 'Suite run', open: (run: string) => openSuiteRun(run), other: () => openRegressionRun('exec-1', MANY_SUITES) },
    { name: 'Regression run', open: (run: string) => openRegressionRun(run, MANY_SUITES), other: () => openSuiteRun('exec-1') },
  ]

  it.each(tables)('$name: the columns come back in every run, for this table only', async ({ open, other }) => {
    const user = userEvent.setup()
    open('exec-1')
    expect(columnShown('Tags')).toBe(true)
    await toggleColumn(user, 'Tags')
    expect(columnShown('Tags')).toBe(false)

    open('exec-2')
    expect(columnShown('Tags')).toBe(false)
    expect(columnShown('Duration')).toBe(true)
    other()
    expect(columnShown('Tags')).toBe(true)
  })

  it.each(tables)('$name: the entries per page come back in every run, for this table only', async ({ open, other }) => {
    open('exec-1')
    expect(rowsShown()).toBe(25)
    await pickPageSize(10)
    expect(rowsShown()).toBe(10)

    open('exec-2')
    expect(rowsShown()).toBe(10)
    other()
    expect(rowsShown()).toBe(25)
  })
})
