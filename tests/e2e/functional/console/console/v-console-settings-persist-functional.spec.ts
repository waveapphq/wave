/** V-CONSOLE-SETTINGS-PERSIST-FUNCTIONAL: a display option changed in the Workbench holds for the open Test, one changed in history until the page is left, and the report's Logs panel remembers its own columns (REQ-3.4.2.7, REQ-4.7.17). */

import { randomUUID } from 'node:crypto'
import { test, expect, type Page, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, E2E_ENV_NAME, ensureEnvironment } from '../../../helpers/config'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import {
  DISPLAY_OPTIONS,
  closeDisplayOptions,
  displaySwitch,
  ensureConsoleOpen,
  expectDisplayOptions,
  openDisplayOptions,
} from '../../../helpers/console-panel'
import { openTest } from '../../../helpers/fn-seed'
import fs from 'fs'
import path from 'path'

function loadFixture(): Record<string, unknown> {
  const fixture = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture.json'), 'utf-8'))
  fixture.name = `Console Settings Persist ${Date.now()}-${randomUUID().slice(0, 6)}`
  return fixture
}

async function environmentId(request: APIRequestContext): Promise<string> {
  await ensureEnvironment(request)
  const resp = await request.get(`${BACKEND_URL}/environments/`)
  const body = await resp.json()
  const env = (body.data as Array<{ id: string; name: string }>).find(
    (e) => e.name === E2E_ENV_NAME,
  )
  expect(env, `environment "${E2E_ENV_NAME}" exists`).toBeTruthy()
  return env!.id
}

async function importFixture(request: APIRequestContext): Promise<string> {
  const createResp = await request.post(`${BACKEND_URL}/tests`, { data: loadFixture() })
  const createBody = await createResp.json().catch(() => null)
  expect(
    createResp.ok(),
    `POST /tests failed: ${createResp.status()} - ${JSON.stringify(createBody)}`,
  ).toBeTruthy()
  return (createBody.data?.id ?? createBody.id) as string
}

async function runTracked(request: APIRequestContext, testId: string, envId: string): Promise<string> {
  const startResp = await request.post(`${BACKEND_URL}/executions`, {
    data: { type: 'test', id: testId, environment_id: envId },
  })
  expect(startResp.ok(), `POST /executions failed: ${startResp.status()}`).toBeTruthy()
  const executionId = ((await startResp.json()).data as { id: string }).id
  await expect
    .poll(
      async () => {
        const resp = await request.get(`${BACKEND_URL}/executions/${executionId}`)
        return (((await resp.json()).data ?? {}) as { status?: string }).status
      },
      { timeout: 30_000, message: 'expected the tracked run to reach a terminal state' },
    )
    .toBe('passed')
  return executionId
}

async function generateJsonReport(request: APIRequestContext, executionId: string): Promise<void> {
  await request.post(`${BACKEND_URL}/executions/${executionId}/report?format=json`)
  await expect
    .poll(
      async () => {
        const resp = await request.get(`${BACKEND_URL}/executions/${executionId}/report?format=json`)
        const job = ((await resp.json()).data ?? {}) as { status?: string }
        expect(job.status, 'report job must not fail').not.toBe('failed')
        return job.status
      },
      { timeout: 30_000, message: 'expected the JSON report job to complete' },
    )
    .toBe('completed')
}

const CHANGED = { Timestamps: false, Level: false, Source: false, 'System Logs': false, textSize: 14 }
const DEFAULTS = { Timestamps: true, Level: true, Source: true, 'System Logs': true, textSize: 12 }

/** Switch the four options off and step the text size to 14. */
async function changeEveryOption(page: Page): Promise<void> {
  const menu = await openDisplayOptions(page)
  for (const option of DISPLAY_OPTIONS) {
    const toggle = displaySwitch(page, option)
    await toggle.click()
    await expect(toggle).not.toBeChecked()
  }
  const increase = menu.getByRole('button', { name: 'Increase text size', exact: true })
  await increase.click()
  await increase.click()
  await expect(menu.getByText('14', { exact: true })).toBeVisible()
  await closeDisplayOptions(page)
}

/** Rows of the console (excludes the source/message spans sharing the prefix). */
function logRows(page: Page) {
  return page
    .locator('[data-testid^="log-entry-"]')
    .filter({ has: page.locator('[data-testid="log-entry-message"]') })
}

test.describe('V-CONSOLE-SETTINGS-PERSIST-FUNCTIONAL: how long a changed display option lasts on each surface', () => {
  test('the open Test keeps it over a reload and not past its close; history until the page is left; the report keeps its own columns', async ({
    page,
    request,
  }) => {
    const envId = await environmentId(request)
    const testId = await importFixture(request)
    const executionId = await runTracked(request, testId, envId)
    await generateJsonReport(request, executionId)

    const historyResp = await request.get(`${BACKEND_URL}/executions/history/${executionId}`)
    const historyLogs = (((await historyResp.json()).data ?? {}) as {
      logs?: Array<{ level?: string; source?: string }>
    }).logs ?? []
    expect(historyLogs.length, 'the tracked run persisted log rows').toBeGreaterThan(0)

    await test.step('the open Test keeps every changed option over a reload', async () => {
      await openTest(page, testId)
      await expectDisplayOptions(page, DEFAULTS)
      await changeEveryOption(page)
      await page.reload()
      await waitForCanvasLoad(page)
      await expectDisplayOptions(page, CHANGED)
    })

    await test.step('history starts from the defaults, whatever the open Test has', async () => {
      await page.goto(`/executions/history/${executionId}`)
      await expect(page.locator('[data-testid="canvas-page"]')).toBeVisible({ timeout: 30_000 })
      await ensureConsoleOpen(page)
      await expectDisplayOptions(page, DEFAULTS)
      await expect(logRows(page).first()).toBeVisible()
      await expect(page.locator('.log-timestamp').first()).toBeVisible()
    })

    await test.step('a change in history applies there: no columns, 14 px, no SYSTEM rows', async () => {
      await changeEveryOption(page)
      await expect(page.locator('.log-timestamp')).toHaveCount(0)
      await expect(page.locator('.level-badge')).toHaveCount(0)
      await expect(page.locator('[data-testid="log-entry-source"]')).toHaveCount(0)
      await expect(logRows(page).first()).toHaveCSS('font-size', '14px')
      await expect(logRows(page)).toHaveCount(historyLogs.filter((entry) => entry.source !== 'SYSTEM').length)
    })

    await test.step('the report log panel starts with its columns on, at its own text size', async () => {
      await page.goto(`/reports/${executionId}`)
      const logsSection = page.getByTestId('report-logs')
      await expect(logsSection).toBeVisible({ timeout: 30_000 })
      await expect(logsSection.locator('.log-timestamp').first()).toBeVisible()
      await expect(logsSection.locator('.level-badge').first()).toBeVisible()
      await expect(logsSection.locator('[data-testid="log-entry-source"]').first()).toBeVisible()
      const reportRows = logsSection
        .locator('[data-testid^="log-entry-"]')
        .filter({ has: page.locator('[data-testid="log-entry-message"]') })
      await expect(reportRows.first()).toHaveCSS('font-size', '12px')
    })

    await test.step('a column hidden in the report stays hidden there after a reload', async () => {
      const logsSection = page.getByTestId('report-logs')
      await page.getByTestId('report-logs-columns').click()
      const sourceItem = page.getByRole('menuitemcheckbox', { name: 'Source' })
      await sourceItem.click()
      await expect(sourceItem).toHaveAttribute('aria-checked', 'false')
      await page.keyboard.press('Escape')
      await expect(logsSection.locator('[data-testid="log-entry-source"]')).toHaveCount(0)
      await page.reload()
      await expect(logsSection.locator('.log-timestamp').first()).toBeVisible({ timeout: 30_000 })
      await expect(logsSection.locator('[data-testid="log-entry-source"]')).toHaveCount(0)
    })

    await test.step('history opened again is back on the defaults, the report column choice aside', async () => {
      await page.goto(`/executions/history/${executionId}`)
      await expect(page.locator('[data-testid="canvas-page"]')).toBeVisible({ timeout: 30_000 })
      await ensureConsoleOpen(page)
      await expectDisplayOptions(page, DEFAULTS)
      await expect(page.locator('[data-testid="log-entry-source"]').first()).toBeVisible()
    })

    await test.step('closing the Test drops its options: the next opening starts from the defaults', async () => {
      await page.goto(`/workbench?editTest=${testId}`)
      await waitForCanvasLoad(page)
      await expectDisplayOptions(page, CHANGED)
      await page.getByTestId('toolbar-close-button').click()
      await expect(page.getByTestId('onboarding-placeholder')).toBeVisible()
      await page.goto(`/workbench?editTest=${testId}`)
      await waitForCanvasLoad(page)
      await expectDisplayOptions(page, DEFAULTS)
    })
  })
})
