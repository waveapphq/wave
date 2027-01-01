/** Run dialog Test Selection search: suite and test names, picks kept, hidden-picks line, Select all shown (REQ-5.2.1.37). */

import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

vi.mock('@/features/regressions/api/crud', () => ({ fetchRegressionSuitesWithTests: vi.fn() }))
vi.mock('@/features/suites/api/crud', () => ({ fetchSuiteTests: vi.fn() }))
vi.mock('@/features/executions/api/executions', () => ({
  startExecution: vi.fn(),
  checkExecution: vi.fn(async () => undefined),
  fetchRunInProgress: vi.fn(async () => false),
}))
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ error: vi.fn() }) }))

import { fetchRegressionSuitesWithTests } from '@/features/regressions/api/crud'
import { fetchSuiteTests } from '@/features/suites/api/crud'
import { useRegressionRunDialog } from '@/features/regressions/hooks/use-regression-run-dialog'
import { RegressionRunDialogView } from '@/features/regressions/components/regression-run-dialog-view'
import { useSuiteRunDialog } from '@/features/suites/hooks/use-suite-run-dialog'
import { SuiteRunDialogView } from '@/features/suites/components/suite-run-dialog-view'

import { moveSeparatorsAway } from '../../../utils/separator-box'

const ENVIRONMENTS = [{ id: 'env-1', name: 'Production' }]
/** What the page reads: its list and the read of a window that opens. */
const ENVIRONMENTS_READ = { environments: ENVIRONMENTS, readLatest: async () => ENVIRONMENTS }

const REGRESSION_SUITES = [
  { id: 's-smoke', name: 'Smoke', tests: [{ id: 't-login', name: 'Login' }, { id: 't-logout', name: 'Logout' }] },
  { id: 's-billing', name: 'Billing', tests: [{ id: 't-invoice', name: 'Invoice' }, { id: 't-refund', name: 'Refund' }] },
]

const SUITE_TESTS = [
  { id: 't-login', name: 'Login' },
  { id: 't-logout', name: 'Logout' },
  { id: 't-invoice', name: 'Invoice' },
]

function RegressionHarness() {
  const hook = useRegressionRunDialog(ENVIRONMENTS_READ)
  return (
    <>
      <button type="button" onClick={() => hook.openForRegression('r-1', 'Nightly')}>open</button>
      <RegressionRunDialogView hook={hook} />
    </>
  )
}

function SuiteHarness() {
  const hook = useSuiteRunDialog(ENVIRONMENTS_READ)
  return (
    <>
      <button type="button" onClick={() => hook.openForSuite('s-1', 'Smoke')}>open</button>
      <SuiteRunDialogView hook={hook} />
    </>
  )
}

async function openRegression() {
  const user = userEvent.setup()
  render(<MemoryRouter><RegressionHarness /></MemoryRouter>)
  await user.click(screen.getByRole('button', { name: 'open' }))
  const dialog = await screen.findByTestId('run-dialog-content')
  expect(within(dialog).getByTestId('run-dialog-selected-count')).toHaveTextContent('4/4 tests in 2 suites')
  return { user, dialog }
}

async function openSuite() {
  const user = userEvent.setup()
  render(<MemoryRouter><SuiteHarness /></MemoryRouter>)
  await user.click(screen.getByRole('button', { name: 'open' }))
  const dialog = await screen.findByTestId('run-dialog-content')
  expect(within(dialog).getByTestId('run-dialog-selected-count')).toHaveTextContent('3/3')
  return { user, dialog }
}

function shownTests(dialog: HTMLElement): string[] {
  return within(dialog).queryAllByTestId('run-dialog-test-item').map((row) => row.textContent ?? '')
}

let separators: ReturnType<typeof moveSeparatorsAway>
afterEach(() => separators.mockRestore())

beforeEach(() => {
  vi.clearAllMocks()
  separators = moveSeparatorsAway()
  vi.mocked(fetchRegressionSuitesWithTests).mockResolvedValue(
    REGRESSION_SUITES as unknown as Awaited<ReturnType<typeof fetchRegressionSuitesWithTests>>,
  )
  vi.mocked(fetchSuiteTests).mockResolvedValue(
    SUITE_TESTS as unknown as Awaited<ReturnType<typeof fetchSuiteTests>>,
  )
})

describe('Run dialog search - regression', () => {
  it('shows a suite whose name matches with all its tests', async () => {
    const { user, dialog } = await openRegression()

    await user.type(within(dialog).getByRole('searchbox', { name: 'Search suites and tests' }), 'smoke')

    expect(within(dialog).getAllByTestId('suite-group-name').map((n) => n.textContent)).toEqual(['Smoke'])
    expect(shownTests(dialog)).toEqual(['Login', 'Logout'])
    expect(within(dialog).queryByText('No tests')).not.toBeInTheDocument()
  })

  it('shows only the matching tests of a suite whose name does not match', async () => {
    const { user, dialog } = await openRegression()

    await user.type(within(dialog).getByRole('searchbox', { name: 'Search suites and tests' }), 'inv')

    expect(within(dialog).getAllByTestId('suite-group-name').map((n) => n.textContent)).toEqual(['Billing'])
    expect(shownTests(dialog)).toEqual(['Invoice'])
  })

  it('keeps every pick through a search and counts the hidden ones in a polite line', async () => {
    const { user, dialog } = await openRegression()
    expect(within(dialog).queryByText(/hidden by the search/)).not.toBeInTheDocument()

    await user.type(within(dialog).getByRole('searchbox', { name: 'Search suites and tests' }), 'inv')

    const line = within(dialog).getByText('3 selected tests are hidden by the search')
    expect(line.closest('[aria-live="polite"]')).not.toBeNull()
    expect(within(dialog).getByTestId('run-dialog-selected-count')).toHaveTextContent('4/4 tests in 2 suites')
  })

  it('names one hidden pick in the singular', async () => {
    const { user, dialog } = await openRegression()
    await user.click(within(dialog).getByRole('checkbox', { name: 'Select All' }))
    await user.click(within(within(dialog).getByTestId('suite-group-s-smoke')).getByRole('checkbox', { name: 'Login' }))
    expect(within(dialog).getByTestId('run-dialog-selected-count')).toHaveTextContent('1/4 tests in 2 suites')

    await user.type(within(dialog).getByRole('searchbox', { name: 'Search suites and tests' }), 'bill')

    expect(within(dialog).getByText('1 selected test is hidden by the search')).toBeInTheDocument()
  })

  it('turns Select All into Select all shown during a search, acting only on the shown tests', async () => {
    const { user, dialog } = await openRegression()
    await user.click(within(dialog).getByRole('checkbox', { name: 'Select All' }))
    expect(within(dialog).getByTestId('run-dialog-selected-count')).toHaveTextContent('0/4 tests in 2 suites')

    await user.type(within(dialog).getByRole('searchbox', { name: 'Search suites and tests' }), 'inv')
    await user.click(within(dialog).getByRole('checkbox', { name: 'Select all shown' }))

    expect(within(dialog).getByTestId('run-dialog-selected-count')).toHaveTextContent('1/4 tests in 2 suites')
    await user.clear(within(dialog).getByRole('searchbox', { name: 'Search suites and tests' }))
    expect(within(dialog).getByRole('checkbox', { name: 'Select All' })).toBeInTheDocument()
    expect(within(dialog).getByRole('checkbox', { name: 'Invoice' })).toBeChecked()
    expect(within(dialog).getByRole('checkbox', { name: 'Refund' })).not.toBeChecked()
  })

  it('says nothing matches when no suite or test name does', async () => {
    const { user, dialog } = await openRegression()

    await user.type(within(dialog).getByRole('searchbox', { name: 'Search suites and tests' }), 'zzz')

    await waitFor(() => expect(within(dialog).getByText('No suites or tests match your search')).toBeInTheDocument())
  })
})

describe('Run dialog search - suite', () => {
  it('keeps every pick through a search and counts the hidden ones', async () => {
    const { user, dialog } = await openSuite()
    const search = within(dialog).getByPlaceholderText('Search tests…')

    await user.type(search, 'log')

    expect(shownTests(dialog)).toEqual(['Login', 'Logout'])
    const line = within(dialog).getByText('1 selected test is hidden by the search')
    expect(line.closest('[aria-live="polite"]')).not.toBeNull()
    expect(within(dialog).getByTestId('run-dialog-selected-count')).toHaveTextContent('3/3')
  })

  it('turns Select All into Select all shown during a search, acting only on the shown tests', async () => {
    const { user, dialog } = await openSuite()
    await user.click(within(dialog).getByRole('checkbox', { name: 'Select All' }))
    expect(within(dialog).getByTestId('run-dialog-selected-count')).toHaveTextContent('0/3')

    await user.type(within(dialog).getByPlaceholderText('Search tests…'), 'log')
    await user.click(within(dialog).getByRole('checkbox', { name: 'Select all shown' }))

    expect(within(dialog).getByTestId('run-dialog-selected-count')).toHaveTextContent('2/3')
    await user.clear(within(dialog).getByPlaceholderText('Search tests…'))
    expect(within(dialog).getByRole('checkbox', { name: 'Invoice' })).not.toBeChecked()
  })
})
