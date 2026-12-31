/** The Run window says at once why a run cannot start, one reason at a time (REQ-5.2.1.28). */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.mock('@/lib/api', async () => (await import('../../../utils/fake-api')).fakeApiModule)

import { RunDialog, type RunDialogProps } from '@/components/shared/dialogs/run-dialog'
import { useRunInProgress } from '@/hooks/use-run-in-progress'
import { answerApi, apiCalls, refusal, resetFakeApi } from '../../../utils/fake-api'
import { moveSeparatorsAway } from '../../../utils/separator-box'

const IN_PROGRESS = 'GET /executions/in-progress'
const RUN_BUSY = 'Another run is in progress.'
const NEITHER = 'Select an Environment and at least one Test.'
const NO_ENVIRONMENT = 'Select an Environment.'
const NO_TEST = 'Select at least one Test.'
const OTHER_REASON = 'The Test "Login" has issues.'

const ENVIRONMENTS = [{ id: 'env-1', name: 'Development' }]
const tests = (selected: boolean) => [{ id: 't1', name: 'Login', selected }]
const suitePicks = (selected: boolean) => ({ entityType: 'suite' as const, suiteTests: { tests: tests(selected) } })
const regressionPicks = (selected: boolean) => ({
  entityType: 'regression' as const,
  regressionSuites: { suites: [{ id: 's1', name: 'Auth', expanded: true, tests: tests(selected) }] },
})

function runWindow(props: Partial<RunDialogProps> = {}) {
  const all: RunDialogProps = {
    open: true,
    onOpenChange: vi.fn(),
    onOpened: vi.fn(),
    entityType: 'test',
    entityName: 'Login',
    entityId: 't1',
    environments: ENVIRONMENTS,
    recentEnvironments: [],
    selectedEnvironmentId: 'env-1',
    onEnvironmentSelect: vi.fn(),
    onRun: vi.fn(),
    onCancel: vi.fn(),
    ...props,
  }
  return (
    <MemoryRouter>
      <RunDialog {...all} />
    </MemoryRouter>
  )
}

const footer = () => within(screen.getByTestId('run-dialog-footer'))
const startButton = () => screen.getByTestId('run-dialog-run')
/** Every reason the window shows, with how it reads to a screen reader. */
const reasons = () =>
  [...footer().queryAllByRole('alert'), ...footer().queryAllByRole('status')].map((strip) => [
    strip.getAttribute('role'),
    strip.textContent,
  ])

/** Lets the read that is on its way answer. */
const settle = () => act(async () => vi.advanceTimersByTimeAsync(0))
const nextRead = () => act(async () => vi.advanceTimersByTimeAsync(1500))

let running: boolean
let separators: ReturnType<typeof moveSeparatorsAway>

beforeEach(() => {
  vi.useFakeTimers()
  separators = moveSeparatorsAway()
  resetFakeApi()
  running = false
  answerApi(IN_PROGRESS, () => ({ in_progress: running }))
})

afterEach(() => {
  separators.mockRestore()
  vi.useRealTimers()
})

describe('what is not picked', () => {
  it.each([
    ['a Test with no Environment', { selectedEnvironmentId: null }, NO_ENVIRONMENT],
    ['a Suite with neither', { ...suitePicks(false), selectedEnvironmentId: null }, NEITHER],
    ['a Suite with no Environment', { ...suitePicks(true), selectedEnvironmentId: null }, NO_ENVIRONMENT],
    ['a Suite with no Test', suitePicks(false), NO_TEST],
    ['a Regression with neither', { ...regressionPicks(false), selectedEnvironmentId: null }, NEITHER],
    ['a Regression with no Environment', { ...regressionPicks(true), selectedEnvironmentId: null }, NO_ENVIRONMENT],
    ['a Regression with no Test', regressionPicks(false), NO_TEST],
    ['a Debug with no Environment', { action: 'debug' as const, selectedEnvironmentId: null }, NO_ENVIRONMENT],
  ])('%s is said at once, and the start is off', async (_case, props, text) => {
    render(runWindow(props))
    expect(startButton()).toBeDisabled()

    expect(reasons()).toEqual([['status', text]])
    expect(footer().getByRole('status', { name: text })).toBeInTheDocument()
    await settle()
    expect(reasons()).toEqual([['status', text]])
  })

  it('names the next thing missing after each pick, and nothing once all is picked', async () => {
    const { rerender } = render(runWindow({ ...suitePicks(false), selectedEnvironmentId: null }))
    await settle()
    expect(reasons()).toEqual([['status', NEITHER]])

    rerender(runWindow(suitePicks(false)))
    expect(reasons()).toEqual([['status', NO_TEST]])

    rerender(runWindow(suitePicks(true)))
    expect(reasons()).toEqual([])
    expect(startButton()).toBeEnabled()
  })

  it('stands left of Cancel', async () => {
    render(runWindow({ selectedEnvironmentId: null }))
    await settle()

    const strip = footer().getByRole('status')

    const cancel = footer().getByRole('button', { name: 'Cancel' })
    expect(strip.compareDocumentPosition(cancel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe('another run', () => {
  it('is said in red before anything not picked, and the start is off', async () => {
    running = true
    render(runWindow({ ...suitePicks(false), selectedEnvironmentId: null }))
    await settle()

    expect(reasons()).toEqual([['alert', RUN_BUSY]])
    expect(footer().getByRole('alert', { name: RUN_BUSY })).toBeInTheDocument()
    expect(startButton()).toBeDisabled()
  })

  it('holds the start back with everything picked', async () => {
    running = true
    render(runWindow())
    await settle()

    expect(reasons()).toEqual([['alert', RUN_BUSY]])
    expect(startButton()).toBeDisabled()
  })

  it('comes and goes by itself while the window is open', async () => {
    render(runWindow())
    await settle()
    expect(apiCalls(IN_PROGRESS)).toHaveLength(1)
    expect(startButton()).toBeEnabled()

    running = true
    await nextRead()
    expect(reasons()).toEqual([['alert', RUN_BUSY]])
    expect(startButton()).toBeDisabled()

    running = false
    await nextRead()
    expect(reasons()).toEqual([])
    expect(startButton()).toBeEnabled()
  })

  it('stays as last read when a read fails', async () => {
    running = true
    render(runWindow())
    await settle()
    expect(reasons()).toEqual([['alert', RUN_BUSY]])

    answerApi(IN_PROGRESS, () => { throw refusal(500, 'Internal Server Error') })
    await nextRead()

    expect(apiCalls(IN_PROGRESS)).toHaveLength(2)
    expect(reasons()).toEqual([['alert', RUN_BUSY]])
    expect(startButton()).toBeDisabled()
  })

  it('holds nothing back before the first answer, a failed first read included', async () => {
    answerApi(IN_PROGRESS, () => { throw refusal(500, 'Internal Server Error') })
    render(runWindow())
    expect(startButton()).toBeEnabled()
    await settle()

    expect(apiCalls(IN_PROGRESS)).toHaveLength(1)
    expect(reasons()).toEqual([])
    expect(startButton()).toBeEnabled()
  })

  it('is asked after no more once the window closed', async () => {
    const { rerender } = render(runWindow())
    await settle()
    await nextRead()
    expect(apiCalls(IN_PROGRESS)).toHaveLength(2)

    rerender(runWindow({ open: false }))
    await act(async () => vi.advanceTimersByTimeAsync(6000))

    expect(apiCalls(IN_PROGRESS)).toHaveLength(2)
  })

  it('drops an answer that comes after the window closed', async () => {
    let answer: (value: unknown) => void = () => {}
    answerApi(IN_PROGRESS, () => new Promise((resolve) => { answer = resolve }))
    const { result, rerender } = renderHook(({ open }) => useRunInProgress(open), { initialProps: { open: true } })
    await settle()
    expect(apiCalls(IN_PROGRESS)).toHaveLength(1)
    rerender({ open: false })

    await act(async () => answer({ in_progress: true }))

    expect(result.current.inProgress).toBe(false)
  })

  it('is asked after by the window that starts a run, not by the one that only picks an Environment', async () => {
    const { unmount } = render(runWindow())
    await settle()
    expect(apiCalls(IN_PROGRESS)).toHaveLength(1)
    unmount()

    render(runWindow({ action: 'select' }))
    await nextRead()

    expect(screen.getByRole('dialog', { name: 'Select Environment' })).toBeInTheDocument()
    expect(apiCalls(IN_PROGRESS)).toHaveLength(1)
  })
})

describe('a start that was refused', () => {
  async function pressStart() {
    fireEvent.click(startButton())
    await settle()
  }

  it('for another reason shows the server text in red and leaves the start on', async () => {
    render(runWindow({ onRun: async () => OTHER_REASON }))
    await settle()
    await pressStart()
    expect(reasons()).toEqual([['alert', OTHER_REASON]])
    expect(startButton()).toBeEnabled()

    await nextRead()

    expect(apiCalls(IN_PROGRESS)).toHaveLength(2)
    expect(reasons()).toEqual([['alert', OTHER_REASON]])
  })

  it('gives its line to another run that begins later', async () => {
    render(runWindow({ onRun: async () => OTHER_REASON }))
    await settle()
    await pressStart()
    expect(reasons()).toEqual([['alert', OTHER_REASON]])

    running = true
    await nextRead()

    expect(reasons()).toEqual([['alert', RUN_BUSY]])
    expect(startButton()).toBeDisabled()
  })

  it('for a run that began in between is cleared by the next read once that run is over', async () => {
    render(runWindow({ onRun: async () => RUN_BUSY }))
    await settle()
    await pressStart()
    expect(reasons()).toEqual([['alert', RUN_BUSY]])

    await nextRead()

    expect(reasons()).toEqual([])
    expect(startButton()).toBeEnabled()
  })

  it('for a run that began in between stays with that run when the choices change', async () => {
    const { rerender } = render(runWindow({ ...suitePicks(true), onRun: async () => RUN_BUSY }))
    await settle()
    running = true
    await pressStart()
    await nextRead()
    expect(reasons()).toEqual([['alert', RUN_BUSY]])

    fireEvent.click(screen.getByRole('checkbox', { name: 'Login' }))
    rerender(runWindow(suitePicks(false)))

    expect(reasons()).toEqual([['alert', RUN_BUSY]])
    expect(startButton()).toBeDisabled()
  })
})

describe('the Environment list', () => {
  it('is asked for again each time the window opens, the one that only picks included', async () => {
    const onOpened = vi.fn()
    const { rerender } = render(runWindow({ onOpened }))
    await settle()
    expect(onOpened).toHaveBeenCalledTimes(1)

    rerender(runWindow({ onOpened, open: false }))
    rerender(runWindow({ onOpened, action: 'select' }))
    await settle()

    expect(onOpened).toHaveBeenCalledTimes(2)
  })
})
