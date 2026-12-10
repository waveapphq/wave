/** V-MCP-RECIPE-SQL-SHELL-CHECKS: validate_recipe takes an Oracle dsn without Host or Database, and a run names a non-POSIX Shell and a CA file that is not PEM text (REQ-3.4.1.6, REQ-3.4.1.1, REQ-4.5.16, REQ-5.2.7.3, REQ-5.2.7.9, REQ-5.2.7.10, REQ-5.2.7.11). */

import fs from 'fs'
import os from 'os'
import path from 'path'
import { test, expect } from '../../../helpers/playwright-fixtures'
import { ensureEnvironment } from '../../../helpers/config'
import { deleteTest } from '../../../helpers/element-types'
import { enableMcpUntilRestart, resetMcpSettings } from '../../../helpers/mcp'
import { resetOwnership } from '../../../helpers/ownership'
import {
  MCP_PORT,
  createFromRecipe,
  rows,
  runOverMcp,
  storedTestDoc,
  tool,
  uniqueName,
  type Doc,
} from './recipe-tool-helpers'

const ORACLE_DSN = '(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=db)(PORT=1521))(CONNECT_DATA=(SERVICE_NAME=FREEPDB1)))'

const NOT_POSIX =
  "Block 'Shell Script' failed: Shell 'python3' is not a POSIX shell. Shell Script supports only sh, bash, dash, zsh, ksh."

/** An Oracle SQL Block; `connection` is written as given, YAML flow style. */
function oracleRecipe(name: string, connection: string): string {
  return `test:
  name: ${name}
flow:
  - block: sql-client
    label: SQL
    settings: {database_type: oracle, username: u, password: p, sql: "select 1 from dual", ${connection}}
`
}

function missing(setting: string): [string, string, string, string] {
  return [
    `flow[0].settings.${setting}`,
    'MISSING_REQUIRED_SETTING',
    `Required setting '${setting}' is missing for block 'sql-client'`,
    `Add settings.${setting}`,
  ]
}

/** The failure report's Block errors, read over MCP. */
function failedBlockErrors(executionId: string): string[] {
  const report = tool('get_failure_report', { execution_id: executionId })
  return ((report.failed_tests ?? []) as Doc[]).flatMap((failed) =>
    ((failed.failed_blocks ?? []) as Doc[]).map((block) => String(block.error)),
  )
}

test.describe('V-MCP-RECIPE-SQL-SHELL-CHECKS: the SQL dsn rule, the Shell probe and the PEM check over MCP', () => {
  const created: string[] = []
  let folder = ''

  test.beforeEach(async ({ page, request }) => {
    await resetOwnership(request)
    await ensureEnvironment(request)
    await enableMcpUntilRestart(page, MCP_PORT)
  })

  test.afterEach(async ({ page, request }) => {
    for (const id of created.splice(0)) await deleteTest(request, id)
    if (folder) fs.rmSync(folder, { recursive: true, force: true })
    folder = ''
    await resetOwnership(request)
    await resetMcpSettings(page)
  })

  test('an Oracle Block with a dsn in Driver options and no Host or Database validates and is created', async ({
    request,
  }) => {
    const name = uniqueName('zz-b8-oracle-dsn')
    const recipe = oracleRecipe(name, `driver_options: {dsn: "${ORACLE_DSN}"}`)

    const verdict = tool('validate_recipe', { recipe })
    expect(rows(verdict), 'no Host or Database finding').toEqual([])
    expect(verdict.valid, JSON.stringify(verdict)).toBe(true)

    const testId = createFromRecipe(recipe)
    created.push(testId)
    const node = ((await storedTestDoc(request, testId)).workflow.nodes as Doc[]).find(
      (entry) => entry.data.elementType === 'sql-client',
    )
    expect(node?.data.config.values.driver_options).toEqual({ dsn: ORACLE_DSN })
    expect(node?.data.config.values.host ?? '', 'no Host is stored').toBe('')
    expect(node?.data.config.values.database ?? '', 'no Database is stored').toBe('')
  })

  test('without a dsn, an Oracle Block still needs Host and Database', () => {
    const blank = tool('validate_recipe', { recipe: oracleRecipe(uniqueName('zz-b8-oracle-no-dsn'), 'driver_options: {}') })
    expect(blank.valid, JSON.stringify(blank)).toBe(false)
    expect(rows(blank)).toEqual([missing('host'), missing('database')])

    const otherKey = tool('validate_recipe', {
      recipe: oracleRecipe(uniqueName('zz-b8-oracle-other-key'), 'driver_options: {mode: "SYSDBA"}'),
    })
    expect(rows(otherKey), 'only a dsn waives the rows').toEqual([missing('host'), missing('database')])
  })

  test('a Shell Script whose Shell is python3 validates, and its run fails with the POSIX shell message', async ({
    request,
  }) => {
    const name = uniqueName('zz-b8-shell-python3')
    const recipe = `test:
  name: ${name}
flow:
  - block: shell-script
    label: Shell Script
    settings:
      shell: python3
      script: "echo probe-ran"
`
    const verdict = tool('validate_recipe', { recipe })
    expect(verdict.valid, 'the probe starts a program, so no save or MCP check refuses the Shell').toBe(true)
    const testId = createFromRecipe(recipe)
    created.push(testId)

    const run = await runOverMcp(request, testId)
    expect(run.verdict).toBe('failed')
    expect(run.messages, 'the console line').toContain(NOT_POSIX)
    expect(run.messages.filter((message) => message.includes('under python3')), 'no start line').toEqual([])
    expect(run.messages.filter((message) => message.includes('probe-ran')), 'the script never ran').toEqual([])
    expect(failedBlockErrors(run.executionId), 'get_failure_report').toEqual([NOT_POSIX])
  })

  test('a SQL Block whose CA Certificate file is not PEM text fails with the row message before it connects', async ({
    request,
  }) => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wave-e2e-not-pem-'))
    const caFile = path.join(folder, 'ca.der')
    // DER bytes: binary, and not valid UTF-8 either.
    fs.writeFileSync(caFile, Buffer.from([0x30, 0x82, 0x03, 0xb8, 0xff, 0xfe, 0x00, 0x01, 0x80, 0x9c]))
    const name = uniqueName('zz-b8-sql-ca-not-pem')
    const recipe = `test:
  name: ${name}
flow:
  - block: sql-client
    label: SQL
    settings:
      database_type: postgresql
      host: 127.0.0.1
      port: "1"
      database: x
      username: u
      password: "not-in-path!"
      tls: true
      ca_cert: ${caFile}
      sql: "select 1"
`
    const testId = createFromRecipe(recipe)
    created.push(testId)

    const expected = `Block 'SQL' failed: CA Certificate is not PEM text: ${caFile}`
    const run = await runOverMcp(request, testId)
    expect(run.verdict).toBe('failed')
    expect(run.messages, 'the console line').toContain(expected)
    expect(failedBlockErrors(run.executionId), 'get_failure_report').toEqual([expected])
  })
})
