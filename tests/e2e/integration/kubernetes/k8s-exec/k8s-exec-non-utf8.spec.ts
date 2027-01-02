/** K8s Exec and K8s Script show a byte that is not UTF-8 as U+FFFD everywhere (REQ-3.4.1.5, REQ-4.6.9). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { getLogTexts, waitForLogText } from '../../../helpers/log-reader'
import {
  getActiveSessionId,
  getSessionVariables,
  importFixtureTest,
  importValidateAndNavigate,
} from '../../../helpers/fixture-import'
import {
  clearSettledWorkbenchSession,
  expectNodeStatus,
  finishRun,
  openRunHistory,
  runTrackedTest,
  startRun,
} from '../../../helpers/k8s-run'
import { seedRun, type SeededRun } from '../../../helpers/k8s-seed'
import { BACKEND_PORT, BACKEND_URL, K8S_ADMIN_TOKEN, K8S_CA_PEM } from '../../../helpers/config'
import { callTool, enableMcpUntilRestart, resetMcpSettings } from '../../../helpers/mcp'
import {
  buildExecFixture,
  CONTAINER_APP,
  EXEC_POD,
  nodeId,
  shellCommand,
  stderrVar,
  stdoutVar,
  type ExecLeg,
} from './cases-exec'

const BOOKEND = 'k8s-exec-non-utf8-done'
const MCP_PORT = Number(BACKEND_PORT) + 765

/** printf writes the Latin-1 byte 0xE9 (octal 351), which is not UTF-8. */
const STDOUT = 'ca\u0066\uFFFD\n'
const STDERR = 'err\uFFFD\n'
const SCRIPT_STDOUT = 'script-ok\uFFFD\n'
const LONE_BYTE = '\uDCE9'

const EXEC_LINE = `[K8SEXEC-NONUTF8] latin out=ca\u0066\uFFFD err=err\uFFFD`
const SCRIPT_LINE = `[K8SEXEC-NONUTF8] latinscript out=script-ok\uFFFD`

function legs(): ExecLeg[] {
  return [
    {
      key: 'latin',
      ids: ['K8SEXEC-NONUTF8'],
      what: 'a command that prints a Latin-1 byte',
      block: 'exec',
      values: {
        pod: EXEC_POD,
        container: CONTAINER_APP,
        command: shellCommand("printf 'ca\\146\\351\\n'; printf 'err\\351\\n' 1>&2"),
      },
      marker: `f'[K8SEXEC-NONUTF8] latin out={${stdoutVar('latin')}.strip()} err={${stderrVar('latin')}.strip()}'`,
    },
    {
      key: 'latinscript',
      ids: ['K8SEXEC-NONUTF8'],
      what: 'a script that prints a Latin-1 byte',
      block: 'script',
      values: { pod: EXEC_POD, container: CONTAINER_APP, script: "printf 'script-ok\\351\\n'\n" },
      marker: `f'[K8SEXEC-NONUTF8] latinscript out={${stdoutVar('latinscript')}.strip()}'`,
    },
  ]
}

let run: SeededRun

function fixture(name: string): Record<string, unknown> {
  return buildExecFixture(legs(), {
    adminToken: K8S_ADMIN_TOKEN,
    caCert: K8S_CA_PEM,
    namespace: run.namespace,
    name,
    bookend: BOOKEND,
  })
}

function expectNoLoneByte(text: string, where: string): void {
  expect(text.includes(LONE_BYTE), `${where} holds the undecodable byte as a lone surrogate`).toBe(false)
}

async function expectLines(page: Page, where: string): Promise<void> {
  const texts = await getLogTexts(page)
  const all = texts.join('\n')
  expect(texts, `${where} shows the Exec line.\n${all}`).toContain(EXEC_LINE)
  expect(texts, `${where} shows the Script line.\n${all}`).toContain(SCRIPT_LINE)
  expectNoLoneByte(all, where)
}

test.describe('K8s Exec output that is not UTF-8 (real kwok cluster)', () => {
  test.beforeAll(async ({ request }) => {
    test.setTimeout(180_000)
    run = await seedRun(request, 'exec')
  })

  test.afterAll(async () => {
    await run?.teardown()
  })

  test('outputs and the live console show the replacement character', async ({ page }) => {
    test.setTimeout(240_000)
    const built = fixture('K8s Exec Non UTF-8 E2E Test')
    await importValidateAndNavigate(page, built, { injectHttp: true })

    const status = await startRun(page)
    const logs = await finishRun(page, status, BOOKEND, 180_000)

    await test.step('Stdout and Stderr hold U+FFFD in the byte place', async () => {
      const sessionId = await getActiveSessionId(page)
      const answer = await page.request.get(`${BACKEND_URL}/workbench/${sessionId}/variables`)
      expect(answer.ok(), `the session variables answer ${answer.status()}: ${await answer.text()}`).toBe(true)
      const vars = await getSessionVariables(page, sessionId)
      expect(vars[stdoutVar('latin')]?.value).toBe(STDOUT)
      expect(vars[stderrVar('latin')]?.value).toBe(STDERR)
      expect(vars[stdoutVar('latinscript')]?.value).toBe(SCRIPT_STDOUT)
      for (const leg of legs()) await expectNodeStatus(page, nodeId(leg), 'success')
    })

    await test.step('the live console shows the replacement character', async () => {
      expect(logs).toContain(EXEC_LINE)
      expect(logs).toContain(SCRIPT_LINE)
      await expectLines(page, 'the live console')
    })
  })

  test('the saved run after a reload and MCP show the replacement character', async ({ page, request }) => {
    test.setTimeout(300_000)
    await clearSettledWorkbenchSession(request)
    const testId = await importFixtureTest(page, fixture('K8s Exec Non UTF-8 Saved E2E Test'), { injectHttp: true })
    const { executionId, verdict } = await runTrackedTest(request, testId, 180_000)
    expect(verdict, 'the tracked run passes').toBe('passed')

    await test.step('the saved run holds U+FFFD in its variables and its log', async () => {
      const response = await request.get(`${BACKEND_URL}/executions/history/${executionId}`)
      expect(response.ok(), `GET /executions/history/${executionId} answered ${response.status()}`).toBe(true)
      const raw = await response.text()
      expectNoLoneByte(raw, 'the saved run')
      const body = JSON.parse(raw)
      const data = (body.data ?? body) as {
        variables: Record<string, unknown>
        logs: Array<{ message?: string }>
      }
      expect(data.variables[stdoutVar('latin')]).toBe(STDOUT)
      expect(data.variables[stderrVar('latin')]).toBe(STDERR)
      expect(data.variables[stdoutVar('latinscript')]).toBe(SCRIPT_STDOUT)
      const messages = data.logs.map((entry) => String(entry.message ?? ''))
      expect(messages).toContain(EXEC_LINE)
      expect(messages).toContain(SCRIPT_LINE)
    })

    await test.step('the saved run reopened and reloaded shows U+FFFD in its console', async () => {
      await openRunHistory(page, executionId)
      await page.reload()
      await expect(page.locator('[data-testid="workbench-page"]')).toHaveAttribute('data-mode', 'history', {
        timeout: 20_000,
      })
      await waitForLogText(page, EXEC_LINE, 20_000)
      await expectLines(page, 'the reloaded saved run')
    })

    await test.step('MCP get_execution and get_run_report answer with U+FFFD', async () => {
      await enableMcpUntilRestart(page, MCP_PORT)
      try {
        const execution = callTool(MCP_PORT, 'get_execution', { execution_id: executionId })
        expect(execution.isError, JSON.stringify(execution.payload)).toBe(false)
        expect(execution.payload.status).toBe('passed')
        expectNoLoneByte(JSON.stringify(execution.payload), 'MCP get_execution')

        const report = callTool(MCP_PORT, 'get_run_report', { execution_id: executionId, format: 'json' })
        expect(report.isError, JSON.stringify(report.payload)).toBe(false)
        const text = JSON.stringify(report.payload)
        expectNoLoneByte(text, 'MCP get_run_report')
        expect(text).toContain(JSON.stringify(STDOUT).slice(1, -1))
        expect(text).toContain(EXEC_LINE)
      } finally {
        await resetMcpSettings(page)
      }
    })
  })
})
