/** A start that fails from the Suite and Regression Run dialogs shows on the row of their buttons (REQ-5.2.7.10). */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'

vi.mock('@/features/executions/api/executions', () => ({ startExecution: vi.fn() }))
vi.mock('@/features/suites/api/crud', () => ({ fetchSuiteTests: vi.fn() }))
vi.mock('@/features/regressions/api/crud', () => ({ fetchRegressionSuitesWithTests: vi.fn() }))
vi.mock('@/features/workbench/api/workbench', () => ({
  workbenchApi: { listSessionArtifacts: vi.fn(async () => ({ items: [] })) },
}))

import { startExecution } from '@/features/executions/api/executions'
import { fetchSuiteTests } from '@/features/suites/api/crud'
import { fetchRegressionSuitesWithTests } from '@/features/regressions/api/crud'
import { useSuiteRunDialog } from '@/features/suites/hooks/use-suite-run-dialog'
import { SuiteRunDialogView } from '@/features/suites/components/suite-run-dialog-view'
import { useRegressionRunDialog } from '@/features/regressions/hooks/use-regression-run-dialog'
import { RegressionRunDialogView } from '@/features/regressions/components/regression-run-dialog-view'
import { ToastContainer, ToastProvider } from '@/components/ui/toast'
import { moveSeparatorsAway } from '../../../utils/separator-box'

const RUN_BUSY = 'Another run is in progress.'
const ENVIRONMENTS = [
  { id: 'env-1', name: 'Development' },
  { id: 'env-2', name: 'Staging' },
]
const TESTS = [
  { id: 't1', name: 'Login' },
  { id: 't2', name: 'Logout' },
]

function SuitePage() {
  const dialog = useSuiteRunDialog({ environments: ENVIRONMENTS })
  return (
    <>
      <button onClick={() => dialog.openForSuite('x-1', 'Nightly')}>Open</button>
      <SuiteRunDialogView hook={dialog} />
    </>
  )
}

function RegressionPage() {
  const dialog = useRegressionRunDialog({ environments: ENVIRONMENTS })
  return (
    <>
      <button onClick={() => dialog.openForRegression('x-1', 'Nightly')}>Open</button>
      <RegressionRunDialogView hook={dialog} />
    </>
  )
}

const footer = () => within(screen.getByTestId('run-dialog-footer'))
const refusal = () => footer().queryByRole('alert')
const runButton = () => footer().getByRole('button', { name: 'Run' })

let separators: ReturnType<typeof moveSeparatorsAway>
afterEach(() => separators.mockRestore())

beforeEach(() => {
  vi.clearAllMocks()
  separators = moveSeparatorsAway()
  vi.mocked(fetchSuiteTests).mockResolvedValue(TESTS as unknown as Awaited<ReturnType<typeof fetchSuiteTests>>)
  vi.mocked(fetchRegressionSuitesWithTests).mockResolvedValue([
    { id: 's1', name: 'Auth', tests: TESTS },
  ] as unknown as Awaited<ReturnType<typeof fetchRegressionSuitesWithTests>>)
  vi.mocked(startExecution).mockRejectedValue(Object.assign(new Error(RUN_BUSY), { status: 409 }))
})

describe.each([
  ['Suite', SuitePage],
  ['Regression', RegressionPage],
])('Run %s dialog - a start that fails', (_name, Page) => {
  async function open() {
    const user = userEvent.setup()
    const router = createMemoryRouter(
      [
        { path: '/', element: <Page /> },
        { path: '/executions/:id', element: <div data-testid="run-page" /> },
      ],
      { initialEntries: ['/'] },
    )
    render(
      <ToastProvider>
        <RouterProvider router={router} />
        <ToastContainer />
      </ToastProvider>,
    )
    await user.click(screen.getByRole('button', { name: 'Open' }))
    await user.click(await screen.findByRole('button', { name: 'Development' }))
    expect(refusal()).not.toBeInTheDocument()
    return { user, router }
  }

  async function openRefused() {
    const opened = await open()
    await opened.user.click(runButton())
    await waitFor(() => expect(startExecution).toHaveBeenCalledTimes(1))
    expect(await footer().findByRole('alert', { name: RUN_BUSY })).toHaveTextContent(RUN_BUSY)
    return opened
  }

  it('says why left of Cancel, raises no toast, and keeps the window with its choices', async () => {
    await openRefused()

    const line = refusal()!
    const cancel = footer().getByRole('button', { name: 'Cancel' })
    expect(line.compareDocumentPosition(cancel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByText('Run not started')).not.toBeInTheDocument()
    expect(screen.getAllByText(RUN_BUSY)).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Development' })).toHaveAttribute('aria-current', 'true')
    expect(runButton()).toBeEnabled()
  })

  it('shows any other reason in the same line with its own text', async () => {
    vi.mocked(startExecution).mockRejectedValue(new Error('The Test "Login" has issues.'))
    const { user } = await open()
    await user.click(runButton())

    expect(await footer().findByRole('alert')).toHaveTextContent('The Test "Login" has issues.')
    expect(screen.queryByText('Run not started')).not.toBeInTheDocument()
  })

  it('goes at the next press of Run, before the answer', async () => {
    const { user, router } = await openRefused()
    let answer: (value: { id: string }) => void = () => {}
    vi.mocked(startExecution).mockReturnValue(new Promise((resolve) => { answer = resolve }))

    await user.click(runButton())

    expect(startExecution).toHaveBeenCalledTimes(2)
    expect(refusal()).not.toBeInTheDocument()
    await act(async () => answer({ id: 'exec-1' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/executions/exec-1'))
  })

  it.each([
    ['another Environment is picked', 'button', 'Staging'],
    ['a Test is left out', 'checkbox', 'Login'],
    ['Select All is pressed', 'checkbox', 'Select All'],
  ])('goes when %s', async (_choice, role, name) => {
    const { user } = await openRefused()

    await user.click(screen.getByRole(role, { name }))

    expect(refusal()).not.toBeInTheDocument()
  })

  it.each(['Cancel', 'Close'])('is gone when the window closed by %s opens again', async (button) => {
    const { user } = await openRefused()
    await user.click(screen.getByRole('button', { name: button }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Open' }))

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(refusal()).not.toBeInTheDocument()
  })

  it('is gone when the window closed by Escape opens again', async () => {
    const { user } = await openRefused()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Open' }))

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(refusal()).not.toBeInTheDocument()
  })
})

describe('Run Regression dialog - a whole Suite left out', () => {
  it('takes the refusal away', async () => {
    const user = userEvent.setup()
    const router = createMemoryRouter([{ path: '/', element: <RegressionPage /> }])
    render(
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>,
    )
    await user.click(screen.getByRole('button', { name: 'Open' }))
    await user.click(await screen.findByRole('button', { name: 'Development' }))
    await user.click(runButton())
    expect(await footer().findByRole('alert')).toHaveTextContent(RUN_BUSY)

    await user.click(screen.getByTestId('suite-group-checkbox'))

    expect(refusal()).not.toBeInTheDocument()
  })
})
