/** The window for picks that were deleted or taken out while the Run window was open (REQ-5.2.1.28). */

import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'

vi.mock('@/lib/api', async () => (await import('../../../utils/fake-api')).fakeApiModule)

import { useEnvironments } from '@/hooks/use-environments'
import { useSuiteRunDialog } from '@/features/suites/hooks/use-suite-run-dialog'
import { SuiteRunDialogView } from '@/features/suites/components/suite-run-dialog-view'
import { useRegressionRunDialog } from '@/features/regressions/hooks/use-regression-run-dialog'
import { RegressionRunDialogView } from '@/features/regressions/components/regression-run-dialog-view'
import { ExecutionToolbar } from '@/features/executions/detail/execution-toolbar'
import { GoneEntityDialog } from '@/components/shared/dialogs/no-longer-available-dialog'
import { useCanvasOptionsStore } from '@/features/workbench/stores/canvas-options-store'
import { ToastContainer, ToastProvider } from '@/components/ui/toast'
import { answerApi, apiCalls, refusal, resetFakeApi, type MissingPicks } from '../../../utils/fake-api'
import { moveSeparatorsAway } from '../../../utils/separator-box'

const DEVELOPMENT = { id: 'env-1', name: 'Development' }
const STAGING = { id: 'env-2', name: 'Staging' }
const LOGIN = { id: 't1', name: 'Login' }
const LOGOUT = { id: 't2', name: 'Logout' }
const REFUND = { id: 't3', name: 'Refund' }

const START = 'POST /executions'
const CHECK = 'POST /executions/check'
const ENVIRONMENTS = 'GET /environments/names'
const FILES = 'GET /workbench/session/artifacts'
const SUITE_TESTS = 'GET /suites/x-1/tests'
const REGRESSION_SUITES = 'GET /regressions/x-1/suites'

const NOT_FOUND = "Environment with ID 'env-1' not found"

function SuitePage() {
  const dialog = useSuiteRunDialog(useEnvironments())
  return (
    <>
      <button onClick={() => dialog.openForSuite('x-1', 'Nightly')}>Open</button>
      <SuiteRunDialogView hook={dialog} />
    </>
  )
}

function RegressionPage() {
  const dialog = useRegressionRunDialog(useEnvironments())
  return (
    <>
      <button onClick={() => dialog.openForRegression('x-1', 'Nightly')}>Open</button>
      <RegressionRunDialogView hook={dialog} />
    </>
  )
}

/** The page of an ended run of the Test Login. */
function TestRunPage() {
  return (
    <ExecutionToolbar
      execution={{ id: 'x-1', name: 'Login', entity_type: 'test', entity_id: 't1', environment_id: 'env-1', status: 'passed' }}
    />
  )
}

/** The page of a past run whose Test was deleted. */
function PastRunPage() {
  const [line, setLine] = useState<string | null>(null)
  return (
    <>
      <button onClick={() => setLine('Test "Login" was deleted.')}>Open in Workbench</button>
      <GoneEntityDialog line={line} buttonLabel="OK" onClose={() => setLine(null)} />
    </>
  )
}

function renderPage(Page: () => React.JSX.Element) {
  const user = userEvent.setup()
  const router = createMemoryRouter(
    [
      { path: '/', element: <Page /> },
      ...['/tests', '/suites', '/regressions', '/executions/:id', '/workbench'].map((path) => ({ path, element: <div /> })),
    ],
    { initialEntries: ['/'] },
  )
  render(
    <ToastProvider>
      <RouterProvider router={router} />
      <ToastContainer />
    </ToastProvider>,
  )
  return { user, router }
}

const runWindow = () => screen.queryByTestId('run-dialog-content')
const warning = () => screen.queryByRole('alertdialog', { name: 'No Longer Available' })
const inWarning = () => within(warning()!)
const buttons = () => inWarning().getAllByRole('button').map((button) => button.textContent)
const strip = () => within(screen.getByTestId('run-dialog-footer')).queryByRole('status')

/** Opens the Run window, picks Development and presses Run. */
async function pressRun(Page: () => React.JSX.Element, opener = 'Open') {
  const opened = renderPage(Page)
  await waitFor(() => expect(apiCalls(ENVIRONMENTS)).toHaveLength(1))
  await opened.user.click(screen.getByRole('button', { name: opener }))
  await opened.user.click(await screen.findByRole('button', { name: 'Development' }))
  await opened.user.click(screen.getByTestId('run-dialog-run'))
  await waitFor(() => expect(apiCalls(START)).toHaveLength(1))
  return opened
}

function refuseStart(missing: MissingPicks, status = 404, message = NOT_FOUND) {
  answerApi(START, () => { throw refusal(status, message, missing) })
}

let separators: ReturnType<typeof moveSeparatorsAway>

beforeEach(() => {
  separators = moveSeparatorsAway()
  resetFakeApi()
  useCanvasOptionsStore.setState(useCanvasOptionsStore.getInitialState(), true)
  answerApi('GET /executions/in-progress', () => ({ in_progress: false }))
  answerApi(ENVIRONMENTS, () => [DEVELOPMENT, STAGING])
  answerApi('GET /workbench/session', () => null)
  answerApi(FILES, () => ({ items: [] }))
  answerApi(SUITE_TESTS, () => [LOGIN, LOGOUT, REFUND])
  answerApi(REGRESSION_SUITES, () => [
    { id: 's1', name: 'Auth', tests: [LOGIN, LOGOUT] },
    { id: 's2', name: 'Payments', tests: [LOGIN, REFUND] },
  ])
})

afterEach(() => separators.mockRestore())

const gone = (suite_id: string | null, ...tests: Array<{ id: string }>) =>
  tests.map((test) => ({ suite_id, test_id: test.id, deleted: true }))
const takenOut = (suite_id: string | null, ...tests: Array<{ id: string }>) =>
  tests.map((test) => ({ suite_id, test_id: test.id, deleted: false }))

describe('the line of a Suite', () => {
  it.each<[string, MissingPicks, string, string[]]>([
    ['an Environment', { environment: true }, 'Environment "Development" was deleted.', []],
    ['a Test', { tests: gone(null, LOGIN) }, 'Test "Login" was deleted.', []],
    ['two Tests', { tests: gone(null, LOGIN, REFUND) }, '2 Tests were deleted.', ['Login', 'Refund']],
    [
      'an Environment and a Test',
      { environment: true, tests: gone(null, LOGIN) },
      'Environment "Development" and Test "Login" were deleted.',
      [],
    ],
    [
      'an Environment and two Tests',
      { environment: true, tests: gone(null, LOGIN, LOGOUT) },
      'Environment "Development" and 2 Tests were deleted.',
      ['Login', 'Logout'],
    ],
    ['a Test taken out', { tests: takenOut(null, LOGIN) }, 'Test "Login" is no longer in Suite "Nightly".', []],
  ])('%s', async (_case, missing, line, listed) => {
    refuseStart(missing)
    await pressRun(SuitePage)

    expect(await screen.findByRole('alertdialog', { name: 'No Longer Available' })).toHaveAccessibleDescription(line)
    for (const name of ['Login', 'Logout', 'Refund']) {
      expect(inWarning().queryAllByText(name), name).toHaveLength(listed.includes(name) ? 1 : 0)
    }
    expect(buttons()).toEqual(['Cancel', 'Select New'])
  })
})

describe('the line of a Regression', () => {
  it.each<[string, MissingPicks, string, Record<string, number>]>([
    ['a Test in two Suites', { tests: [...gone('s1', LOGIN), ...gone('s2', LOGIN)] }, 'Test "Login" was deleted.', {}],
    [
      'two Tests, one of them in two Suites',
      { tests: [...gone('s1', LOGIN, LOGOUT), ...gone('s2', LOGIN)] },
      '2 Tests were deleted.',
      { Auth: 1, Payments: 1, Login: 2, Logout: 1 },
    ],
    ['a Suite', { suites: [{ suite_id: 's1', deleted: true }] }, 'Suite "Auth" was deleted.', {}],
    [
      'two Suites',
      { suites: [{ suite_id: 's1', deleted: true }, { suite_id: 's2', deleted: true }] },
      '2 Suites were deleted.',
      { Auth: 1, Payments: 1 },
    ],
    ['a Test taken out', { tests: takenOut('s1', LOGOUT) }, 'Test "Logout" is no longer in Suite "Auth".', {}],
    [
      'two Tests taken out',
      { tests: [...takenOut('s1', LOGOUT), ...takenOut('s2', REFUND)] },
      '2 Tests are no longer in their Suites.',
      { Auth: 1, Payments: 1, Logout: 1, Refund: 1 },
    ],
    ['a Suite taken out', { suites: [{ suite_id: 's2', deleted: false }] }, 'Suite "Payments" is no longer in this Regression.', {}],
    [
      'two Suites taken out',
      { suites: [{ suite_id: 's1', deleted: false }, { suite_id: 's2', deleted: false }] },
      '2 Suites are no longer in this Regression.',
      { Auth: 1, Payments: 1 },
    ],
    [
      'an Environment deleted and two Tests taken out',
      { environment: true, tests: takenOut('s1', LOGIN, LOGOUT) },
      'Environment "Development" was deleted. 2 Tests are no longer in their Suites.',
      { Auth: 1, Login: 1, Logout: 1 },
    ],
  ])('%s', async (_case, missing, line, listed) => {
    refuseStart(missing, 400, "Test 't1' is not part of suite 's1'")
    await pressRun(RegressionPage)

    expect(await screen.findByRole('alertdialog', { name: 'No Longer Available' })).toHaveAccessibleDescription(line)
    for (const name of ['Auth', 'Payments', 'Login', 'Logout', 'Refund']) {
      expect(inWarning().queryAllByText(name), name).toHaveLength(listed[name] ?? 0)
    }
    expect(buttons()).toEqual(['Cancel', 'Select New'])
  })
})

describe('the window', () => {
  beforeEach(() => refuseStart({ environment: true, tests: gone(null, LOGIN, LOGOUT) }))

  it('opens with the focus on Select New, then the list and Cancel', async () => {
    const { user } = await pressRun(SuitePage)
    expect(await screen.findByRole('alertdialog', { name: 'No Longer Available' })).toBeInTheDocument()

    expect(inWarning().getByRole('button', { name: 'Select New' })).toHaveFocus()
    await user.tab()
    expect(document.activeElement).toHaveTextContent('Login')
    expect(document.activeElement).toHaveTextContent('Logout')
    expect(document.activeElement).not.toHaveRole('button')
    await user.tab()
    expect(inWarning().getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await user.tab()
    expect(inWarning().getByRole('button', { name: 'Select New' })).toHaveFocus()
  })

  it('names its list of what was deleted by its line', async () => {
    await pressRun(SuitePage)
    await screen.findByRole('alertdialog', { name: 'No Longer Available' })

    const list = inWarning().getByRole('group', { name: 'Environment "Development" and 2 Tests were deleted.' })
    expect(within(list).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Login', 'Logout'])
  })

  it('hands the focus back to the control that opened it', async () => {
    const { user } = renderPage(PastRunPage)
    const opener = screen.getByRole('button', { name: 'Open in Workbench' })
    await user.click(opener)
    expect(inWarning().getByRole('button', { name: 'OK' })).toHaveFocus()

    await user.keyboard('{Enter}')

    expect(warning()).not.toBeInTheDocument()
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('stays on Escape and on a click outside it', async () => {
    const { user } = await pressRun(SuitePage)
    await screen.findByRole('alertdialog', { name: 'No Longer Available' })

    await user.keyboard('{Escape}')
    fireEvent.pointerDown(document.body)
    fireEvent.click(document.body)

    expect(warning()).toBeInTheDocument()
    expect(runWindow()).toBeInTheDocument()
  })

  it('stands in place of the red line and of a toast, and starts nothing', async () => {
    const { router } = await pressRun(SuitePage)
    await screen.findByRole('alertdialog', { name: 'No Longer Available' })

    expect(screen.queryByText(NOT_FOUND)).not.toBeInTheDocument()
    expect(apiCalls(START)).toHaveLength(1)
    expect(router.state.location.pathname).toBe('/')
  })

  it('Cancel closes both windows', async () => {
    const { user } = await pressRun(SuitePage)
    await screen.findByRole('alertdialog', { name: 'No Longer Available' })

    await user.click(inWarning().getByRole('button', { name: 'Cancel' }))

    expect(warning()).not.toBeInTheDocument()
    expect(runWindow()).not.toBeInTheDocument()
  })
})

describe('Select New', () => {
  async function selectNew(user: ReturnType<typeof userEvent.setup>) {
    await screen.findByRole('alertdialog', { name: 'No Longer Available' })
    await user.click(inWarning().getByRole('button', { name: 'Select New' }))
    expect(warning()).not.toBeInTheDocument()
    expect(runWindow()).toBeInTheDocument()
  }

  it('goes back to a Suite without the deleted Test and keeps the other picks', async () => {
    refuseStart({ tests: gone(null, LOGIN) })
    const { user } = await pressRun(SuitePage)
    await selectNew(user)

    expect(screen.queryByRole('checkbox', { name: 'Login' })).not.toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Logout' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Refund' })).toBeChecked()
    expect(screen.getByRole('button', { name: 'Development' })).toHaveAttribute('aria-current', 'true')
    expect(strip()).not.toBeInTheDocument()
  })

  it('goes back without the deleted Environment, which is picked no more', async () => {
    refuseStart({ environment: true })
    const { user } = await pressRun(SuitePage)
    answerApi(ENVIRONMENTS, () => [STAGING])
    await selectNew(user)

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Development' })).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Staging' })).not.toHaveAttribute('aria-current', 'true')
    expect(strip()).toHaveTextContent('Select an Environment.')
    expect(screen.getByTestId('run-dialog-run')).toBeDisabled()
    expect(screen.getByTestId('run-dialog-selected-count')).toHaveTextContent('3/3')
  })

  it('leaves a Suite whose only Tests are gone with no Test', async () => {
    refuseStart({ tests: gone(null, LOGIN, LOGOUT, REFUND) })
    const { user } = await pressRun(SuitePage)
    await selectNew(user)

    expect(screen.getByText('No tests in this suite')).toBeInTheDocument()
    expect(strip()).toHaveTextContent('Select at least one Test.')
  })

  it('takes a deleted Test out of each Suite of a Regression, and a deleted Suite whole', async () => {
    refuseStart({ suites: [{ suite_id: 's2', deleted: true }], tests: gone('s1', LOGIN) })
    const { user } = await pressRun(RegressionPage)
    await selectNew(user)

    expect(screen.queryByTestId('suite-group-s2')).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'Login' })).not.toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Logout' })).toBeChecked()
    expect(strip()).not.toBeInTheDocument()
  })
})

describe('the started thing itself deleted', () => {
  it.each([
    ['Suite', SuitePage, 'Open', 'Suite "Nightly" was deleted.', 'Back to Suites', '/suites'],
    ['Regression', RegressionPage, 'Open', 'Regression "Nightly" was deleted.', 'Back to Regressions', '/regressions'],
    ['Test', TestRunPage, 'Re-run', 'Test "Login" was deleted.', 'Back to Tests', '/tests'],
  ])('a %s: only that, with the way back to its list', async (_name, Page, opener, line, button, address) => {
    refuseStart({ entity: true })
    const { user, router } = await pressRun(Page, opener)

    expect(await screen.findByRole('alertdialog', { name: 'No Longer Available' })).toHaveAccessibleDescription(line)
    expect(buttons()).toEqual([button])
    expect(inWarning().getByRole('button', { name: button })).toHaveFocus()
    await user.click(inWarning().getByRole('button', { name: button }))

    await waitFor(() => expect(router.state.location.pathname).toBe(address))
    expect(warning()).not.toBeInTheDocument()
    expect(runWindow()).not.toBeInTheDocument()
  })

  it.each([
    ['Suite', SuitePage, SUITE_TESTS, 'Suite "Nightly" was deleted.', 'Back to Suites'],
    ['Regression', RegressionPage, REGRESSION_SUITES, 'Regression "Nightly" was deleted.', 'Back to Regressions'],
  ])('a %s found gone at the click shows the window alone, with no toast', async (_name, Page, route, line, button) => {
    answerApi(route, () => { throw refusal(404, "It with ID 'x-1' not found") })
    const { user } = renderPage(Page)
    await user.click(screen.getByRole('button', { name: 'Open' }))
    await waitFor(() => expect(apiCalls(route)).toHaveLength(1))

    expect(await screen.findByRole('alertdialog', { name: 'No Longer Available' })).toHaveAccessibleDescription(line)
    expect(buttons()).toEqual([button])
    expect(runWindow()).not.toBeInTheDocument()
    expect(screen.queryByText(/^Could Not Load/)).not.toBeInTheDocument()
  })
})

describe('with files the run would delete', () => {
  const fileWindow = () => screen.queryByRole('alertdialog', { name: /Files/ })

  beforeEach(() => {
    answerApi(FILES, () => ({ items: [{ path: 'report.csv', size_bytes: 1, created_at: '2026-01-01T00:00:00Z' }] }))
    answerApi(CHECK, () => ({ ready: true }))
    answerApi(START, () => ({ id: 'exec-9' }))
  })

  async function pressRunWithFiles(Page: () => React.JSX.Element) {
    const opened = renderPage(Page)
    await opened.user.click(screen.getByRole('button', { name: 'Open' }))
    await opened.user.click(await screen.findByRole('button', { name: 'Development' }))
    await opened.user.click(screen.getByTestId('run-dialog-run'))
    await waitFor(() => expect(apiCalls(FILES)).not.toHaveLength(0))
    await waitFor(() => expect(apiCalls(CHECK)).toHaveLength(1))
    return opened
  }

  it('the warning comes first, and no file is asked about', async () => {
    answerApi(CHECK, () => { throw refusal(404, NOT_FOUND, { environment: true }) })
    await pressRunWithFiles(SuitePage)

    expect(await screen.findByRole('alertdialog', { name: 'No Longer Available' })).toHaveAccessibleDescription(
      'Environment "Development" was deleted.',
    )
    expect(fileWindow()).not.toBeInTheDocument()
    expect(apiCalls(START)).toHaveLength(0)
  })

  it('another run that began in between is said in the line, and no file is asked about', async () => {
    answerApi(CHECK, () => { throw refusal(409, 'Another run is in progress.') })
    await pressRunWithFiles(SuitePage)

    expect(await screen.findByRole('alert')).toHaveTextContent('Another run is in progress.')
    expect(fileWindow()).not.toBeInTheDocument()
    expect(apiCalls(START)).toHaveLength(0)
  })

  it.each([
    ['Suite', SuitePage],
    ['Regression', RegressionPage],
  ])('the run of a %s that can start asks about the files, then starts with what was checked', async (_name, Page) => {
    const { user, router } = await pressRunWithFiles(Page)
    await waitFor(() => expect(fileWindow()).toBeInTheDocument())
    expect(apiCalls(START)).toHaveLength(0)

    await user.click(within(fileWindow()!).getByRole('button', { name: 'Run' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/executions/exec-9'))
    expect(apiCalls(START)).toHaveLength(1)
    expect(apiCalls(CHECK)[0].body).toEqual(apiCalls(START)[0].body)
  })
})

describe('the Environment list of a Run window', () => {
  it('is read again at each opening and keeps no pick of an Environment that is gone', async () => {
    const { user } = renderPage(SuitePage)
    await waitFor(() => expect(apiCalls(ENVIRONMENTS)).toHaveLength(1))
    let answer: (list: unknown) => void = () => {}
    answerApi(ENVIRONMENTS, () => new Promise((resolve) => { answer = resolve }))
    await user.click(screen.getByRole('button', { name: 'Open' }))

    // The old list shows until the answer comes.
    await user.click(await screen.findByRole('button', { name: 'Development' }))
    await waitFor(() => expect(apiCalls(ENVIRONMENTS)).toHaveLength(2))
    answer([STAGING, { id: 'env-3', name: 'QA' }])

    expect(await screen.findByRole('button', { name: 'QA' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Development' })).not.toBeInTheDocument()
    expect(strip()).toHaveTextContent('Select an Environment.')
  })

  it('stays as it was when the read fails, the pick too', async () => {
    const { user } = renderPage(RegressionPage)
    await waitFor(() => expect(apiCalls(ENVIRONMENTS)).toHaveLength(1))
    answerApi(ENVIRONMENTS, () => { throw refusal(500, 'Internal Server Error') })
    await user.click(screen.getByRole('button', { name: 'Open' }))
    await user.click(await screen.findByRole('button', { name: 'Development' }))
    await waitFor(() => expect(apiCalls(ENVIRONMENTS)).toHaveLength(2))

    expect(screen.getByRole('button', { name: 'Development' })).toHaveAttribute('aria-current', 'true')
    expect(screen.getByRole('button', { name: 'Staging' })).toBeInTheDocument()
    expect(strip()).not.toBeInTheDocument()
  })
})
