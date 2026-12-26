/** The tables of a Suite run and a Regression run in the address (REQ-5.2.1.50, REQ-5.2.1.40). */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('@/features/executions/api/export', () => ({ downloadExecutionExport: vi.fn() }))

import { RegressionExecutionTable } from '@/features/executions/detail/regression-execution-table'
import { SuiteExecutionTable } from '@/features/executions/detail/suite-execution-table'
import type { ExecutionTestRow } from '@/features/executions/detail/_shared'
import { ToastProvider } from '@/components/ui/toast'
import { address, query, renderAt, step } from '../../../utils/address-router'

const PAGE = '/executions/exec-1'
const row = (id: string, name: string, status: string) =>
  ({ id, name, status, duration: 1, run_id: `run-${id}` }) as ExecutionTestRow
const TESTS = [row('t1', 'Login', 'passed'), row('t2', 'Checkout', 'failed'), row('t3', 'Refund', 'excluded')]
const NAMES = ['Login', 'Checkout', 'Refund']

const shown = () => NAMES.filter((name) => screen.queryAllByText(name).length > 0)

beforeEach(() => {
  sessionStorage.clear()
})

describe.each([
  ['Suite run', <SuiteExecutionTable key="suite" executionId="exec-1" tests={TESTS} />],
  [
    'Regression run',
    <RegressionExecutionTable
      key="regression"
      executionId="exec-1"
      suites={TESTS.map((test) => ({ id: `s-${test.id}`, name: test.name, status: test.status, duration: 1, tests: [test] }))}
    />,
  ],
])('the table of a %s', (_name, table) => {
  const openAt = (entry: string) =>
    renderAt(table, PAGE, [entry], (router) => <ToastProvider>{router}</ToastProvider>)

  it('status=all shows Excluded too', () => {
    openAt(`${PAGE}?status=all`)

    expect(shown()).toEqual(NAMES)
  })

  it('opens with the status and search of the address', () => {
    openAt(`${PAGE}?status=failed,excluded&search=ref`)

    expect(shown()).toEqual(['Refund'])
    expect(screen.getByRole('searchbox')).toHaveValue('ref')
  })

  it('leaving Passed out is one step that names the rest, and Back shows the default again', async () => {
    const user = userEvent.setup()
    const { router } = openAt(PAGE)
    expect(shown()).toEqual(['Login', 'Checkout'])
    expect(address(router)).toBe(PAGE)
    await user.click(screen.getByTestId('filter-status'))
    await user.click(await screen.findByRole('option', { name: 'Passed' }))
    await waitFor(() => expect(shown()).toEqual(['Checkout']))
    expect(query(router).get('status')).not.toBeNull()
    const status = query(router).get('status')!.split(',')
    expect(status).toContain('failed')
    expect(status).not.toContain('passed')
    expect(status).not.toContain('excluded')

    await step(router, -1)

    expect(address(router)).toBe(PAGE)
    expect(shown()).toEqual(['Login', 'Checkout'])
  })

  it('a filter with every status taken out writes status=all and shows Excluded', async () => {
    const user = userEvent.setup()
    const { router } = openAt(`${PAGE}?status=failed`)
    expect(shown()).toEqual(['Checkout'])
    await user.click(screen.getByTestId('filter-status'))
    await user.click(await screen.findByRole('option', { name: 'Failed' }))

    await waitFor(() => expect(query(router).get('status')).toBe('all'))
    expect(shown()).toEqual(NAMES)
  })

  it('a finished search stands in the address, and Back undoes it', async () => {
    const user = userEvent.setup()
    const { router } = openAt(PAGE)
    expect(shown()).toEqual(['Login', 'Checkout'])
    await user.type(screen.getByRole('searchbox'), 'log')
    await waitFor(() => expect(shown()).toEqual(['Login']))
    expect(query(router).get('search')).toBe('log')
    expect(query(router).get('status')).toBeNull()

    await step(router, -1)

    expect(shown()).toEqual(['Login', 'Checkout'])
  })
})
