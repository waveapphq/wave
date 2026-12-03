/** V-PLUGIN-EXCEL-FUNCTIONAL: Excel Parser end-to-end execution (REQ-3.4.1.13, REQ-3.4.3.1, REQ-3.4.3.2, REQ-3.4.3.3, REQ-3.5.1.16). */

import { test, expect, type APIRequestContext, type Page } from '../../../helpers/playwright-fixtures'
import { runTexts, runLines, recordRuns } from '../../../helpers/log-reader'
import { importValidateAndNavigate } from '../../../helpers/fixture-import'
import { uploadTestData } from '../../../helpers/testdata'
import { selectEnvironment } from '../../../helpers/workbench'
import fs from 'fs'
import path from 'path'

test.beforeEach(async ({ page }) => {
  await recordRuns(page)
})

function loadFixture(name: string): Record<string, unknown> {
  return JSON.parse(
    fs.readFileSync(path.resolve(__dirname, `${name}.fixture.json`), 'utf-8'),
  ) as Record<string, unknown>
}

const EXPECTED: Record<string, string[]> = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, 'expected.json'), 'utf-8'),
)

/** The workbooks checked into the backend's Excel fixtures, by fixture name. */
const WORKBOOK_DIR = path.resolve(
  __dirname,
  '../../../../../backend/tests/plugins/excel_parser/fixtures',
)
const TEST_DATA: Record<string, string[]> = {
  'real-file': ['sample_workbook.xlsx', 'macro_book.xlsm'],
}

/** Put a fixture's workbooks in the test's own Test Data, where testdata:// reads them. */
async function seedTestData(
  request: APIRequestContext,
  testId: string,
  name: string,
): Promise<void> {
  for (const file of TEST_DATA[name] ?? []) {
    await uploadTestData(request, testId, '', file, fs.readFileSync(path.join(WORKBOOK_DIR, file)), {
      mimeType: 'application/octet-stream',
    })
  }
}

async function runToTerminal(page: Page): Promise<string> {
  await selectEnvironment(page)
  await page.locator('[data-testid="run-button"]').click()
  const status = page.locator('[data-testid="workflow-status"]')
  await expect(status).not.toHaveAttribute('data-status', 'idle', { timeout: 10_000 })
  await expect(status).not.toHaveAttribute('data-status', 'running', { timeout: 90_000 })
  return (await status.getAttribute('data-status')) ?? 'unknown'
}

// Passing fixtures: every expected console line must appear.

const PASSING = ['roundtrip', 'real-file', 'loop-rows']

for (const name of PASSING) {
  test(`Excel functional: ${name}`, async ({ page, request }) => {
    const testId = await importValidateAndNavigate(page, loadFixture(name))
    await seedTestData(request, testId, name)

    const status = await runToTerminal(page)
    const logs = await runTexts(page)
    if (status !== 'passed') {
      const lines = await runLines(page)
      test.info().annotations.push({
        type: 'error-logs',
        description: JSON.stringify(lines.slice(-20)),
      })
    }
    expect(status, `workflow ${name} must pass`).toBe('passed')

    const missing = EXPECTED[name].filter((line) => !logs.includes(line))
    expect(
      missing,
      `Missing expected console lines for ${name}:\n${JSON.stringify(missing, null, 2)}\n\nGot:\n${logs.join('\n')}`,
    ).toEqual([])
  })
}

// Aborting fixtures: the run FAILS at the node with the exact error message.

const ABORTING: Array<{ name: string; node: string; errorText: string }> = [
  {
    name: 'abort-xls',
    node: 'read-legacy',
    errorText:
      'Unsupported workbook format: legacy.xls. Excel supports .xlsx and .xlsm - save the file as .xlsx',
  },
  {
    name: 'abort-missing-sheet',
    node: 'read-missing',
    errorText: 'Sheet not found: Nope. Available sheets: Orders',
  },
  {
    name: 'abort-mismatch',
    node: 'read-schema-fail',
    errorText: "Type mismatch in column 'code': 'abc' is not a valid integer",
  },
]

for (const { name, node, errorText } of ABORTING) {
  test(`Excel functional abort: ${name}`, async ({ page }) => {
    await importValidateAndNavigate(page, loadFixture(name))

    const status = await runToTerminal(page)
    expect(status, `workflow ${name} must fail`).toBe('failed')

    await expect(page.locator(`[data-testid="workflow-node-${node}"]`)).toHaveAttribute(
      'data-execution-status',
      'failed',
    )

    const lines = await runLines(page)
    expect(
      lines.some((l) => l.includes(errorText)),
      `Expected console ERROR containing:\n  ${errorText}\nGot:\n${lines.join('\n')}`,
    ).toBeTruthy()
  })
}
