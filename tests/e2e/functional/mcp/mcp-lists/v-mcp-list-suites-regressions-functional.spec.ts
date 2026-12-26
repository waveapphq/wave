/** V-MCP-LIST-SUITES-REGRESSIONS: list_suites and list_regressions answer each last status, skipped after a skipped run (REQ-5.2.7.8, REQ-5.2.1.36, REQ-5.2.1.37). */

import { test, expect } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { enableMcpUntilRestart, resetMcpSettings } from '../../../helpers/mcp'
import { seedFinishedRun } from '../../../helpers/seed-execution'
import {
  deleteEntities,
  e2eEnvironmentId,
  seedQuickTest,
  seedRegression,
  seedSkipTest,
  seedSuite,
  startTrackedRun,
  uniqueName,
  waitForRunEnd,
} from '../../../helpers/tracked-run'
import { MCP_PORT, callMcp, rowsOf } from './list-client'

const STATUSES = ['passed', 'failed', 'stopped', 'skipped'] as const

test.describe('V-MCP-LIST-SUITES-REGRESSIONS: the last status over MCP', () => {
  const made = { tests: [] as string[], suites: [] as string[], regressions: [] as string[] }
  const runs: string[] = []

  test.beforeEach(async ({ page }) => {
    await enableMcpUntilRestart(page, MCP_PORT)
  })

  test.afterEach(async ({ page, request }) => {
    for (const id of runs.splice(0)) await request.delete(`${BACKEND_URL}/executions/${id}`).catch(() => undefined)
    await deleteEntities(request, { regressions: made.regressions.splice(0), suites: made.suites.splice(0), tests: made.tests.splice(0) })
    await resetMcpSettings(page)
  })

  /** The status each listed row of the seeded prefix answers, by name. */
  function statuses(tool: 'list_suites' | 'list_regressions', prefix: string): Record<string, unknown> {
    const rows = rowsOf(callMcp(tool, { search: prefix }), tool)
    return Object.fromEntries(rows.map((row) => [String(row.name).slice(prefix.length + 1), row.status]))
  }

  for (const tool of ['list_suites', 'list_regressions'] as const) {
    test(`${tool} answers the status of each last run, and never_run without one`, async ({ request }) => {
      const prefix = uniqueName(`zz-mcp-${tool}`)
      const type = tool === 'list_suites' ? 'suite' : 'regression'
      const seed = async (label: string): Promise<{ id: string; name: string }> => {
        const name = `${prefix} ${label}`
        const id = await (type === 'suite' ? seedSuite(request, name, []) : seedRegression(request, name, []))
        ;(type === 'suite' ? made.suites : made.regressions).push(id)
        return { id, name }
      }
      await seed('never_run')
      for (const status of STATUSES) {
        const { id, name } = await seed(status)
        runs.push((await seedFinishedRun(request, { entityType: type, entityId: id, name, status, startedHoursAgo: 2, endedHoursAgo: 1 })).id)
      }
      const expected = Object.fromEntries(['never_run', ...STATUSES].map((status) => [status, status]))
      expect(statuses(tool, prefix), `${tool} names each status`).toEqual(expected)
    })
  }

  test('a Regression whose Halt skipped every Test reads skipped on both, and its passed twin reads passed', async ({ request }) => {
    const prefix = uniqueName('zz-mcp-skipped')
    const environmentId = await e2eEnvironmentId(request)
    const skip = await seedSkipTest(request, `${prefix} skip`, 'suite')
    const pass = await seedQuickTest(request, `${prefix} pass`)
    made.tests.push(skip, pass)
    for (const [label, members, ends] of [['skipped', [skip, pass], 'skipped'], ['passed', [pass], 'passed']] as const) {
      const suite = await seedSuite(request, `${prefix} ${label}`, [...members])
      made.suites.push(suite)
      const regression = await seedRegression(request, `${prefix} ${label}`, [suite])
      made.regressions.push(regression)
      for (const [type, id] of [['suite', suite], ['regression', regression]] as const) {
        const run = await startTrackedRun(request, type, id, environmentId)
        runs.push(run)
        expect(await waitForRunEnd(request, run), `the ${label} ${type} run`).toBe(ends)
      }
    }
    expect(statuses('list_regressions', prefix), 'an ended run never reads running').toEqual({ skipped: 'skipped', passed: 'passed' })
    expect(statuses('list_suites', prefix)).toEqual({ skipped: 'skipped', passed: 'passed' })
  })
})
