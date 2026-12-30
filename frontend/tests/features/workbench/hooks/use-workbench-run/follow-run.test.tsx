/** Following a run: listen, read, show, then what came meanwhile; the same after every reconnect (REQ-5.2.7.15, REQ-3.2.1.1). */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'

vi.mock('@/lib/api', async () => (await import('../../../../utils/fake-api')).fakeApiModule)

import type { MirroredRun } from '@/features/workbench/api/ownership'
import { useWorkbenchRun } from '@/features/workbench/hooks/use-workbench-run/hook'
import { useExecutionStore } from '@/features/workbench/stores/execution-store'
import { useLogStore } from '@/features/workbench/stores/log-store'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { ToastContainer, ToastProvider } from '@/components/ui/toast'
import { usePageBlockStore } from '@/stores/page-block-store'
import { answerApi, apiCalls, refusal, resetFakeApi } from '../../../../utils/fake-api'
import {
  askedTopics,
  confirm,
  cutConnection,
  dropConnection,
  holdConfirmations,
  openConnection,
  reconnect,
  sendEvent,
} from '../../../../utils/fake-socket'

const SESSION = 'GET /workbench/session'
const STATUS = 'GET /workbench/run-1/status'
const VARIABLES = 'GET /workbench/run-1/variables'
const RUN_TOPIC = 'workbench:run-1'
const VARIABLE_TOPIC = 'variable:run-1'
const RESTART_LINE = 'WAVE run was interrupted (backend restart). Workflow is stopped'
const GONE = "Workbench session 'run-1' not found or expired"

const RUN: MirroredRun = {
  sessionId: 'run-1',
  testId: 'test-1',
  testName: 'Checkout',
  environmentId: 'env-1',
  environmentName: 'Staging',
  status: 'running',
  executionId: null,
  startedBy: 'person',
}

const session = (status: string, block_states: Record<string, string>, more: object = {}) => ({
  session_id: 'run-1',
  test_id: 'test-1',
  test_name: 'Checkout',
  websocket_topic: RUN_TOPIC,
  status,
  block_states,
  variable_scopes: [null],
  started_by: 'person',
  ...more,
})

const block = (id: string, status: string) => ({
  type: 'block_status_changed',
  block_id: id,
  block_name: id.toUpperCase(),
  status,
})

const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

/** The Blocks the canvas would paint. */
function painted(): Record<string, string> {
  const { activeExecutionId, executions } = useExecutionStore.getState()
  const blocks = activeExecutionId ? executions[activeExecutionId].blocks : {}
  return Object.fromEntries(Object.entries(blocks).map(([id, state]) => [id, state.status]))
}

const restartLines = () => useLogStore.getState().entries.filter((entry) => entry.message === RESTART_LINE)
const toasts = () => document.querySelectorAll('[data-toast]').length

const goToResults = vi.fn()
const variableEvents: unknown[] = []

async function mountHook() {
  const rendered = renderHook(() => useWorkbenchRun(), {
    wrapper: ({ children }) => (
      <ToastProvider>
        {children}
        <ToastContainer />
      </ToastProvider>
    ),
  })
  act(() => {
    rendered.result.current.registerTrackedTerminalHandler(goToResults)
    rendered.result.current.registerVariableHandler((event) => variableEvents.push(event))
  })
  await wait(0)
  return rendered
}

type Run = Awaited<ReturnType<typeof mountHook>>['result']

/** Starts to follow the announced run, as the mirror does; the answer waits for the test. */
async function follow(result: Run) {
  const attach = result.current.attachToAnnouncedRun as (run: MirroredRun) => Promise<void>
  await act(async () => {
    void attach(RUN)
    await vi.advanceTimersByTimeAsync(0)
  })
}

/** A tab that shows the run: `a` passed, `b` runs. */
async function showRun(more: object = {}) {
  const rendered = await mountHook()
  answerApi(SESSION, () => session('running', { a: 'passed', b: 'running' }, more))
  await follow(rendered.result)
  expect(rendered.result.current.status).toBe('running')
  expect(painted()).toEqual({ a: 'success', b: 'running' })
  return rendered
}

beforeEach(async () => {
  vi.useFakeTimers()
  resetFakeApi()
  goToResults.mockClear()
  variableEvents.length = 0
  useWorkflowStore.getState().reset()
  useWorkflowStore.getState().setEditingTest('test-1', 'Checkout')
  useExecutionStore.getState().clearAllExecutions()
  useLogStore.getState().clearLogs()
  usePageBlockStore.setState({ block: null, retrying: false })
  answerApi(SESSION, () => null)
  answerApi(VARIABLES, () => ({ variables: {} }))
  await openConnection()
})

afterEach(async () => {
  await dropConnection()
  vi.useRealTimers()
})

describe('a tab that begins to follow', () => {
  it('waits for the confirmation of both topics before it reads', async () => {
    const { result } = await mountHook()
    const readsBefore = apiCalls(SESSION).length
    answerApi(SESSION, () => session('running', { a: 'running' }))
    holdConfirmations()

    await follow(result)
    expect(askedTopics()).toContain(RUN_TOPIC)
    expect(apiCalls(SESSION)).toHaveLength(readsBefore)

    confirm(RUN_TOPIC)
    await wait(0)
    expect(askedTopics()).toContain(VARIABLE_TOPIC)
    confirm(VARIABLE_TOPIC)
    await wait(0)

    expect(result.current.sessionId).toBe('run-1')
    expect(painted()).toEqual({ a: 'running' })
  })

  it('applies what came during the read after it, in order, an event older than the read too', async () => {
    const { result } = await mountHook()
    let answer: (value: unknown) => void = () => {}
    answerApi(SESSION, () => new Promise((resolve) => { answer = resolve }))
    await follow(result)
    expect(askedTopics()).toEqual(expect.arrayContaining([RUN_TOPIC, VARIABLE_TOPIC]))

    // The read was made after `a` passed and before `b` did.
    await sendEvent(RUN_TOPIC, block('a', 'running'))
    await sendEvent(RUN_TOPIC, block('a', 'passed'))
    await sendEvent(RUN_TOPIC, block('b', 'running'))
    await sendEvent(RUN_TOPIC, block('b', 'passed'))
    await sendEvent(RUN_TOPIC, block('c', 'running'))
    expect(painted()).toEqual({})
    await act(async () => {
      answer(session('running', { a: 'passed', b: 'running' }))
      await vi.advanceTimersByTimeAsync(0)
    })

    expect(painted()).toEqual({ a: 'success', b: 'success', c: 'running' })
    expect(result.current.status).toBe('running')
    expect(result.current.currentBlock).toEqual({ blockId: 'c', blockName: 'C' })
  })

  it('shows the end of a run that ended during the read, with every Block', async () => {
    const { result } = await mountHook()
    let answer: (value: unknown) => void = () => {}
    answerApi(SESSION, () => new Promise((resolve) => { answer = resolve }))
    await follow(result)

    await sendEvent(RUN_TOPIC, block('a', 'passed'))
    await sendEvent(RUN_TOPIC, { type: 'execution_completed', status: 'passed' })
    await act(async () => {
      answer(session('running', { a: 'running' }))
      await vi.advanceTimersByTimeAsync(0)
    })

    expect(result.current.status).toBe('passed')
    expect(painted()).toEqual({ a: 'success' })
    expect(goToResults).not.toHaveBeenCalled()
  })

  it('reads the variables too, and hands on a value set meanwhile after them', async () => {
    const { result } = await mountHook()
    answerApi(SESSION, () => session('running', { a: 'running' }))
    let answer: (value: unknown) => void = () => {}
    answerApi(VARIABLES, () => new Promise((resolve) => { answer = resolve }))
    await follow(result)
    const change = { type: 'variable_changed', name: 'v1', value: 'set-1' }

    await sendEvent(VARIABLE_TOPIC, change)
    await act(async () => {
      answer({ variables: { v1: { value: 'start', type: 'string' } } })
      await vi.advanceTimersByTimeAsync(0)
    })

    expect(variableEvents).toEqual([
      {
        type: 'session_variables_restored',
        scopes: [{ functionPath: [], variables: { v1: { value: 'start', type: 'string' } } }],
      },
      change,
    ])
  })

  it('blocks the page when its first read fails, and follows once Try Again can read', async () => {
    const { result } = await mountHook()
    answerApi(SESSION, () => { throw refusal(503, 'Service Unavailable') })
    await follow(result)
    expect(usePageBlockStore.getState().block?.title).toBe('Could not load announced run')
    answerApi(SESSION, () => session('running', { a: 'running' }))

    await act(async () => {
      void usePageBlockStore.getState().block!.retry()
      await vi.advanceTimersByTimeAsync(0)
    })

    expect(usePageBlockStore.getState().block).toBeNull()
    expect(result.current.status).toBe('running')
    await sendEvent(RUN_TOPIC, block('a', 'passed'))
    expect(painted()).toEqual({ a: 'success' })
  })

  it('leaves the topics of the run before when the next one is followed', async () => {
    const { result } = await showRun()
    const next = { ...RUN, sessionId: 'run-2' }
    answerApi(SESSION, () => session('running', { x: 'running' }, { session_id: 'run-2', websocket_topic: 'workbench:run-2' }))
    answerApi('GET /workbench/run-2/variables', () => ({ variables: {} }))

    await act(async () => {
      void (result.current.attachToAnnouncedRun as (run: MirroredRun) => Promise<void>)(next)
      await vi.advanceTimersByTimeAsync(0)
    })
    await sendEvent(RUN_TOPIC, block('b', 'passed'))

    expect(result.current.sessionId).toBe('run-2')
    expect(painted()).toEqual({ x: 'running' })
  })
})

describe('a tab whose connection came back', () => {
  /** Cuts the connection, changes what the server answers, and joins again. */
  async function comeBack(answers: () => void) {
    cutConnection()
    answers()
    await reconnect((ms) => vi.advanceTimersByTimeAsync(ms))
    await wait(0)
  }

  it.each(['passed', 'failed', 'stopped', 'skipped'])('shows the end of a run that %s during the cut, with every Block', async (status) => {
    const { result } = await showRun()

    await comeBack(() => answerApi(SESSION, () => session(status, { a: 'passed', b: 'failed', c: 'skipped' })))

    expect(result.current.status).toBe(status)
    expect(painted()).toEqual({ a: 'success', b: 'failed', c: 'skipped' })
    expect(restartLines()).toHaveLength(0)
    expect(goToResults).not.toHaveBeenCalled()
  })

  it('goes on with a run that still goes, from its true state', async () => {
    const { result } = await showRun()
    await comeBack(() => answerApi(SESSION, () => session('running', { a: 'passed', b: 'passed', c: 'running' })))
    expect(painted()).toEqual({ a: 'success', b: 'success', c: 'running' })

    await sendEvent(RUN_TOPIC, block('c', 'passed'))
    await sendEvent(RUN_TOPIC, { type: 'execution_completed', status: 'passed' })

    expect(painted()).toEqual({ a: 'success', b: 'success', c: 'success' })
    expect(result.current.status).toBe('passed')
  })

  it('does the same for a run this tab started itself', async () => {
    const { result } = await mountHook()
    let own = ''
    answerApi('POST /workbench/run', (body) => {
      own = (body as { session_id: string }).session_id
      return { session_id: own, status: 'running', websocket_topic: `workbench:${own}`, warnings: [] }
    })
    await act(async () => {
      void result.current.startRun({ testId: 'test-1', environmentId: 'env-1' })
      await vi.advanceTimersByTimeAsync(0)
    })
    await sendEvent(`workbench:${own}`, block('a', 'running'))
    expect(painted()).toEqual({ a: 'running' })

    await comeBack(() => {
      answerApi(`GET /workbench/${own}/variables`, () => ({ variables: {} }))
      answerApi(SESSION, () => session('passed', { a: 'passed' }, { session_id: own, websocket_topic: `workbench:${own}` }))
    })

    expect(result.current.status).toBe('passed')
    expect(painted()).toEqual({ a: 'success' })
  })

  it.each(['passed', 'failed', 'stopped', 'skipped'])(
    'asks after a session that is no longer the one of the run, and shows its end: %s',
    async (status) => {
      const { result } = await showRun()

      await comeBack(() => {
        answerApi(SESSION, () => null)
        answerApi(STATUS, () => ({ session_id: 'run-1', status, current_block: null, progress: null }))
      })

      expect(apiCalls(STATUS)).toHaveLength(1)
      expect(result.current.status).toBe(status)
      expect(painted().a).toBe('success')
      expect(painted().b).not.toBe('running')
      expect(restartLines()).toHaveLength(0)
      expect(toasts()).toBe(0)
    },
  )

  it('changes nothing on a failed read and tries again every 1.5 seconds', async () => {
    const { result } = await showRun()
    await comeBack(() => answerApi(SESSION, () => { throw refusal(503, 'Service Unavailable') }))
    const failed = apiCalls(SESSION).length
    expect(result.current.status).toBe('running')
    expect(painted()).toEqual({ a: 'success', b: 'running' })
    expect(usePageBlockStore.getState().block).toBeNull()

    await wait(1400)
    expect(apiCalls(SESSION)).toHaveLength(failed)
    await wait(100)
    expect(apiCalls(SESSION)).toHaveLength(failed + 1)
    expect(result.current.status).toBe('running')
    answerApi(SESSION, () => session('passed', { a: 'passed', b: 'passed' }))
    await wait(1500)

    expect(result.current.status).toBe('passed')
    expect(painted()).toEqual({ a: 'success', b: 'success' })
    expect(toasts()).toBe(0)
  })

  it('takes no answer about the session for no restart, and asks again', async () => {
    const { result } = await showRun()
    await comeBack(() => {
      answerApi(SESSION, () => null)
      answerApi(STATUS, () => { throw refusal(503, 'Service Unavailable') })
    })
    expect(apiCalls(STATUS)).toHaveLength(1)
    expect(result.current.status).toBe('running')
    expect(restartLines()).toHaveLength(0)

    answerApi(STATUS, () => ({ session_id: 'run-1', status: 'failed' }))
    await wait(1500)

    expect(result.current.status).toBe('failed')
  })

  it('asks no more about a run that is over', async () => {
    const { result } = await showRun()
    await sendEvent(RUN_TOPIC, { type: 'execution_completed', status: 'passed' })
    expect(result.current.status).toBe('passed')
    const reads = apiCalls(SESSION).length

    await comeBack(() => answerApi(SESSION, () => null))
    await wait(3000)

    expect(apiCalls(SESSION)).toHaveLength(reads)
    expect(result.current.status).toBe('passed')
    expect(painted().a).toBe('success')
  })

  describe('and finds that WAVE restarted', () => {
    const restarted = () => {
      answerApi(SESSION, () => null)
      answerApi(STATUS, () => { throw refusal(404, GONE) })
    }

    it.each([
      ['running', {}],
      ['paused', { status: 'paused', paused_node_id: 'b', block_states: { a: 'passed', b: 'running' } }],
      ['of an assistant', { execution_id: 'exec-1', started_by: 'assistant' }],
    ])('ends a run %s as Stopped with one line, no toast and no change of page', async (_case, more) => {
      const rendered = await mountHook()
      answerApi(SESSION, () => session('running', { a: 'passed', b: 'running' }, more))
      await follow(rendered.result)
      expect(rendered.result.current.isRunning).toBe(true)
      useLogStore.getState().addEntry({
        id: 'held',
        timestamp: '2026-01-01T00:00:00.000Z',
        level: 'INFO',
        message: 'a line of the run',
        source: 'Log',
      })

      await comeBack(restarted)

      expect(rendered.result.current.status).toBe('stopped')
      expect(rendered.result.current.isRunning).toBe(false)
      expect(painted()).toEqual({ a: 'success', b: 'stopped' })
      expect(restartLines()).toHaveLength(1)
      expect(restartLines()[0]).toMatchObject({ level: 'ERROR', source: 'SYSTEM' })
      expect(useLogStore.getState().entries.map((entry) => entry.message)).toEqual(['a line of the run', RESTART_LINE])
      expect(useWorkflowStore.getState().pausedNodeId).toBeNull()
      expect(toasts()).toBe(0)
      expect(goToResults).not.toHaveBeenCalled()
    })

    it('counts the line as an error and lets it through every filter', async () => {
      await showRun()
      useLogStore.getState().setErrorCount(2)
      useLogStore.getState().setMinLevel('FATAL')

      await comeBack(restarted)

      const store = useLogStore.getState()
      expect(store.errorCount).toBe(3)
      expect(store.getFilteredEntries({ showSystemLogs: false }).map((entry) => entry.message)).toEqual([RESTART_LINE])
      act(() => store.setErrorFilterActive(true))
      expect(useLogStore.getState().getFilteredEntries().map((entry) => entry.message)).toEqual([RESTART_LINE])
      act(() => store.setMinLevel('DEBUG'))
    })

    it('adds no line when WAVE could still write it itself', async () => {
      const { result } = await showRun()
      useLogStore.getState().addEntry({
        id: 'server-1',
        timestamp: '2026-01-01T00:00:00.000Z',
        level: 'ERROR',
        message: RESTART_LINE,
        source: 'SYSTEM',
      })
      await sendEvent(RUN_TOPIC, { type: 'execution_completed', status: 'stopped', interrupted: true })
      expect(result.current.status).toBe('stopped')
      expect(painted()).toEqual({ a: 'success', b: 'stopped' })

      await comeBack(restarted)
      await wait(3000)

      expect(restartLines()).toHaveLength(1)
    })
  })
})

describe('the buttons of a run the restart cut off', () => {
  type Button = 'stopRun' | 'continueExecution' | 'skipBlockAtPause' | 'stepOver' | 'stepInto' | 'repeatStep'

  const BUTTONS: Array<[Button, string]> = [
    ['stopRun', 'POST /workbench/run-1/stop'],
    ['continueExecution', 'POST /workbench/run-1/continue'],
    ['skipBlockAtPause', 'POST /workbench/run-1/skip-block'],
    ['stepOver', 'POST /workbench/run-1/step-over'],
    ['stepInto', 'POST /workbench/run-1/step-into'],
    ['repeatStep', 'POST /workbench/run-1/repeat-step'],
  ]

  async function press(button: Button, route: string, status: () => unknown) {
    const { result } = await showRun({ status: 'running' })
    await sendEvent(RUN_TOPIC, { type: 'debug_breakpoint_hit', node_id: 'b', node_name: 'B' })
    expect(result.current.status).toBe('paused')
    answerApi(route, () => { throw refusal(404, "Workbench session 'run-1' not found") })
    answerApi(SESSION, () => null)
    answerApi(STATUS, status)
    await act(async () => {
      void result.current[button]()
      await vi.advanceTimersByTimeAsync(0)
    })
    return result
  }

  it.each(BUTTONS)('%s ends the run as Stopped with the one line and no toast', async (button, route) => {
    const result = await press(button, route, () => { throw refusal(404, GONE) })

    expect(result.current.status).toBe('stopped')
    expect(painted()).toEqual({ a: 'success', b: 'stopped' })
    expect(restartLines()).toHaveLength(1)
    expect(toasts()).toBe(0)

    // The reconnect that follows finds the same restart and adds nothing.
    cutConnection()
    await reconnect((ms) => vi.advanceTimersByTimeAsync(ms))
    await wait(3000)
    expect(restartLines()).toHaveLength(1)
  })

  it.each(BUTTONS)('%s shows the end of a run that is over by itself, with no line and no toast', async (button, route) => {
    const result = await press(button, route, () => ({ session_id: 'run-1', status: 'failed' }))

    expect(result.current.status).toBe('failed')
    expect(restartLines()).toHaveLength(0)
    expect(toasts()).toBe(0)
  })
})

describe('a tab whose run is announced no more', () => {
  it.each(['passed', 'stopped'])('reads the end it has not seen: %s', async (status) => {
    const { result } = await showRun()
    answerApi(SESSION, () => session(status, { a: 'passed', b: status }))

    await act(async () => {
      result.current.detachFromAnnouncedRun(true)
      await vi.advanceTimersByTimeAsync(0)
    })

    expect(result.current.status).toBe(status)
    expect(painted()).toEqual({ a: 'success', b: status === 'passed' ? 'success' : 'stopped' })
    expect(goToResults).not.toHaveBeenCalled()
  })

  it('keeps the end it saw', async () => {
    const { result } = await showRun()
    await sendEvent(RUN_TOPIC, block('b', 'passed'))
    await sendEvent(RUN_TOPIC, { type: 'execution_completed', status: 'passed' })

    await act(async () => {
      result.current.detachFromAnnouncedRun(true)
      await vi.advanceTimersByTimeAsync(0)
    })

    expect(result.current.status).toBe('passed')
    expect(painted()).toEqual({ a: 'success', b: 'success' })
  })
})
