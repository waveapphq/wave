/** V-MCP-RECIPE-SQL-ORACLE-DSN-FUNCTIONAL: an Oracle dsn stands in for Host, Port and Database over MCP (REQ-3.4.1.6, REQ-3.4.1.19). */

import { test, expect } from '../../../helpers/playwright-fixtures'
import { ensureEnvironment } from '../../../helpers/config'
import { deleteTest } from '../../../helpers/element-types'
import { validateTest } from '../../../helpers/fn-seed'
import { enableMcpUntilRestart, resetMcpSettings } from '../../../helpers/mcp'
import { resetOwnership } from '../../../helpers/ownership'
import {
  MCP_PORT,
  createFromRecipe,
  findingsOf,
  freeSlot,
  rows,
  storedTestDoc,
  tool,
  uniqueName,
  type Doc,
} from './recipe-tool-helpers'

const DSN = 'dbhost:1521/FREEPDB1'
const AMENDED_DSN = 'dbhost:1522/FREEPDB1'
const DSN_WAIVER = {
  field: 'driver_options',
  key: 'dsn',
  when: { field: 'database_type', values: ['oracle'] },
}
const DSN_SENTENCE = 'on Oracle, dsn replaces Host, Port and Database'

/** One SQL Block that names neither Host nor Database, with the given database type and dsn. */
function dsnRecipe(testName: string, databaseType: string, dsn: string, label = 'Query'): string {
  return `test:
  name: ${testName}
flow:
  - block: sql-client
    label: ${label}
    settings:
      operation: run_sql
      database_type: ${databaseType}
      username: wave
      password: x
      sql: "SELECT 1 FROM dual"
      driver_options: {dsn: "${dsn}"}
`
}

/** The validate_recipe and create_test_from_recipe answer for a Block missing Host and Database. */
const MISSING_HOST_AND_DATABASE = [
  [
    'flow[0].settings.host',
    'MISSING_REQUIRED_SETTING',
    "Required setting 'host' is missing for block 'sql-client'",
    'Add settings.host',
  ],
  [
    'flow[0].settings.database',
    'MISSING_REQUIRED_SETTING',
    "Required setting 'database' is missing for block 'sql-client'",
    'Add settings.database',
  ],
]

function param(block: Doc, name: string): Doc {
  const found = ((block.parameters ?? []) as Doc[]).find((item) => item.name === name)
  expect(found, `sql-client declares ${name}`).toBeTruthy()
  return found as Doc
}

async function sqlValues(request: Parameters<typeof storedTestDoc>[0], testId: string): Promise<Doc> {
  const nodes = ((await storedTestDoc(request, testId)).workflow.nodes ?? []) as Doc[]
  const node = nodes.find((item) => item.data?.elementType === 'sql-client')
  expect(node, 'the SQL Block is stored').toBeTruthy()
  return { label: node!.data.label, ...(node!.data.config?.values ?? {}) } as Doc
}

test.describe('V-MCP-RECIPE-SQL-ORACLE-DSN-FUNCTIONAL: a dsn-only Oracle SQL Block over MCP', () => {
  const created: string[] = []

  test.beforeEach(async ({ page, request }) => {
    await resetOwnership(request)
    await ensureEnvironment(request)
    await enableMcpUntilRestart(page, MCP_PORT)
  })

  test.afterEach(async ({ page, request }) => {
    for (const id of created.splice(0)) await deleteTest(request, id)
    await resetOwnership(request)
    await resetMcpSettings(page)
  })

  test('get_block waives Host, Port and Database for an Oracle dsn and names the TLS refusal', () => {
    const block = tool('get_block', { block_id: 'sql-client' })
    for (const name of ['host', 'port', 'database']) {
      expect(param(block, name).waived_when, `${name} is waived by an Oracle dsn`).toEqual(DSN_WAIVER)
    }
    expect(param(block, 'username').waived_when, 'Username stays required with a dsn').toBeUndefined()
    expect(param(block, 'host').required_when, 'Host keeps its network rule').toEqual({
      field: 'database_type',
      values: ['postgresql', 'mysql', 'oracle', 'mssql'],
    })

    const description = String(param(block, 'driver_options').description)
    expect(description, 'the dsn sentence stays').toContain(DSN_SENTENCE)
    const tlsSentences = description.split(/(?<=\.)\s+/).filter((s) => /\bTLS\b/.test(s) && /refuse/i.test(s))
    expect(tlsSentences, `one sentence names the TLS refusal rule: ${description}`).toHaveLength(1)
  })

  test('a dsn-only Oracle recipe validates, creates, checks clean as stored and amends', async ({ page, request }) => {
    const testName = uniqueName('zz-mcp-oracle-dsn')
    const recipe = dsnRecipe(testName, 'oracle', DSN)

    await test.step('validate_recipe accepts it', () => {
      const verdict = tool('validate_recipe', { recipe })
      expect(findingsOf(verdict, 'MISSING_REQUIRED_SETTING'), JSON.stringify(verdict)).toEqual([])
      expect(verdict.valid, JSON.stringify(verdict)).toBe(true)
    })

    const testId = createFromRecipe(recipe)
    created.push(testId)

    await test.step('the stored Block holds the dsn and no Host or Database', async () => {
      const values = await sqlValues(request, testId)
      expect(values.database_type).toBe('oracle')
      expect(values.driver_options).toEqual({ dsn: DSN })
      expect(values.host ?? '', 'no Host stored').toBe('')
      expect(values.database ?? '', 'no Database stored').toBe('')
    })

    await test.step('the stored Test checks clean for a run', async () => {
      const validation = await validateTest(request, testId, 'run')
      expect(validation.errors, JSON.stringify(validation.errors)).toEqual([])
      const required = (validation.warnings as Doc[]).filter((w) =>
        /\b(host|port|database)\b/i.test(String(w.message ?? JSON.stringify(w))),
      )
      expect(required, JSON.stringify(validation.warnings)).toEqual([])
    })

    await test.step('amend_test_from_recipe accepts a new dsn', async () => {
      await freeSlot(page, request)
      const amended = tool('amend_test_from_recipe', {
        test_ref: testId,
        recipe: dsnRecipe(testName, 'oracle', AMENDED_DSN, 'Query amended'),
      })
      expect(findingsOf(amended, 'MISSING_REQUIRED_SETTING'), JSON.stringify(amended)).toEqual([])
      expect(amended.amended, JSON.stringify(amended)).toBe(true)
      const values = await sqlValues(request, testId)
      expect(values.label).toBe('Query amended')
      expect(values.driver_options).toEqual({ dsn: AMENDED_DSN })
    })
  })

  test('a blank dsn on Oracle and a dsn on PostgreSQL leave Host and Database required', () => {
    const cases: Array<[string, string, string]> = [
      ['Oracle, blank dsn', 'oracle', ''],
      ['PostgreSQL, dsn set', 'postgresql', DSN],
    ]
    for (const [label, databaseType, dsn] of cases) {
      const recipe = dsnRecipe(uniqueName('zz-mcp-oracle-dsn-refused'), databaseType, dsn)
      const verdict = tool('validate_recipe', { recipe })
      expect(verdict.valid, `${label}: ${JSON.stringify(verdict)}`).toBe(false)
      expect(rows(verdict), label).toEqual(MISSING_HOST_AND_DATABASE)
      const refused = tool('create_test_from_recipe', { recipe })
      expect(refused.created, `${label}: ${JSON.stringify(refused)}`).toBe(false)
      expect(rows(refused), label).toEqual(MISSING_HOST_AND_DATABASE)
    }
  })
})
