/** V-MCP-LIST-REGRESSIONS-FUNCTIONAL: list_regressions over the MCP endpoint (REQ-5.2.7.2, REQ-5.2.7.8, REQ-5.2.7.13). */

import { test, expect } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { enableMcpUntilRestart, resetMcpSettings } from '../../../helpers/mcp'
import { seedFinishedRun } from '../../../helpers/seed-execution'
import {
  MASKED_VARIABLES,
  MCP_PORT,
  VARIABLES,
  listRows,
  listViaApi,
  readEntity,
  seedEntity,
  sweep,
} from '../mcp-suites/organize-tools'

const PREFIX = 'zz-mcp-list_regressions-'
const MEMBER_SUITE = `${PREFIX}1`
const FIRST_REGRESSION = `${PREFIX}2`
const SECOND_REGRESSION = `${PREFIX}3`
const THIRD_REGRESSION = `${PREFIX}4`
const NO_MATCH = `${PREFIX}none`
const MARKED_DESCRIPTION = 'Holds the Mixed Case Release marker'

test.describe('V-MCP-LIST-REGRESSIONS-FUNCTIONAL: list_regressions', () => {
  const seeded: string[] = []
  const runs: string[] = []

  test.beforeEach(async ({ page, request }) => {
    await sweep(request, PREFIX)
    const suiteId = await seedEntity(request, '/suites', { name: MEMBER_SUITE })
    seeded.length = 0
    seeded.push(
      await seedEntity(request, '/regressions', {
        name: FIRST_REGRESSION,
        description: 'Plain description',
        tags: ['zz-mcp-list'],
        suites: [suiteId],
        variables: VARIABLES,
      }),
      await seedEntity(request, '/regressions', { name: SECOND_REGRESSION, description: MARKED_DESCRIPTION }),
      await seedEntity(request, '/regressions', { name: THIRD_REGRESSION, description: '' }),
    )
    await enableMcpUntilRestart(page, MCP_PORT)
  })

  test.afterEach(async ({ page, request }) => {
    for (const id of runs.splice(0)) await request.delete(`${BACKEND_URL}/executions/${id}`).catch(() => undefined)
    await sweep(request, PREFIX)
    await resetMcpSettings(page)
  })

  test('sends one row per Regression, each as the GET API shows it, the secret masked', async ({ request }) => {
    const answer = listRows('list_regressions')
    expect(answer.isError, answer.texts.join('\n')).toBe(false)
    const ids = answer.rows.map((row) => String(row.id))
    expect(new Set(ids).size, 'no Regression is listed twice').toBe(ids.length)
    const apiRows = await listViaApi(request, '/regressions')
    expect([...ids].sort()).toEqual(apiRows.map((row) => String(row.id)).sort())

    for (const regressionId of seeded) {
      const row = answer.rows.find((entry) => entry.id === regressionId)
      expect(row, `${regressionId} matches its row in the GET list`).toEqual(
        apiRows.find((entry) => entry.id === regressionId),
      )
      const stored = await readEntity(request, '/regressions', regressionId)
      expect(row?.name).toBe(stored.name)
      expect(row?.description).toBe(stored.description)
      expect(row?.tags).toEqual(stored.tags)
      expect(row?.suites).toEqual(stored.suites)
      expect(row?.variables).toEqual(stored.variables)
    }
    expect(answer.rows.find((entry) => entry.id === seeded[0])?.variables).toEqual(MASKED_VARIABLES)
  })

  test('search matches name and description case-insensitively, and no match returns no output', () => {
    const byName = listRows('list_regressions', { search: THIRD_REGRESSION.toUpperCase() })
    expect.soft(byName.isError, byName.texts.join('\n')).toBe(false)
    expect
      .soft(byName.rows.map((row) => row.id), 'a search in other case matches the name')
      .toEqual([seeded[2]])

    const byDescription = listRows('list_regressions', { search: 'mixed CASE release' })
    expect.soft(byDescription.isError, byDescription.texts.join('\n')).toBe(false)
    expect
      .soft(byDescription.rows.map((row) => row.id), 'a search in other case matches the description')
      .toEqual([seeded[1]])

    const none = listRows('list_regressions', { search: NO_MATCH })
    expect.soft(none.isError, none.texts.join('\n')).toBe(false)
    expect.soft(none.texts, 'a search that matches nothing sends no output').toEqual([])
  })

  test('last_run of a finished run is the time it ended, not the time it started', async ({ request }) => {
    const run = await seedFinishedRun(request, {
      entityType: 'regression',
      entityId: seeded[0],
      name: FIRST_REGRESSION,
      startedHoursAgo: 5,
      endedHoursAgo: 2,
    })
    runs.push(run.id)
    const answer = listRows('list_regressions', { search: FIRST_REGRESSION })
    expect(answer.isError, answer.texts.join('\n')).toBe(false)
    const row = answer.rows.find((entry) => entry.id === seeded[0])
    expect(row, `${FIRST_REGRESSION} is listed: ${answer.texts.join('\n')}`).toBeTruthy()
    expect(Date.parse(String(row?.last_run)), `last_run ${row?.last_run} is the end ${run.endedAt}`).toBe(Date.parse(run.endedAt))
  })
})
