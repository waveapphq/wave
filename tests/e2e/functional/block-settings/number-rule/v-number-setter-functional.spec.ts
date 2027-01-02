/** V-NUMBER-SETTER: Variable Setter rows keep the one number rule at Save, in the window and in the run (VARSET-6, VARSET-8, REQ-3.1.3.14, REQ-3.4.3.8). */

import fs from 'fs'
import path from 'path'
import { test, expect } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import {
  getActiveSessionId,
  getSessionVariables,
  importExpectingErrors,
  importValidateAndNavigate,
} from '../../../helpers/fixture-import'
import { expectNodeStatus, finishRunAnyVerdict, startRun } from '../../../helpers/k8s-run'
import { runEntries, recordRuns } from '../../../helpers/log-reader'
import { messagesOf, refusalOf, typeKeys } from '../../../helpers/number-entry'
import { openBlockSheet } from '../../../helpers/workbench'
import { runToken } from '../../../helpers/element-types'

test.beforeEach(async ({ page }) => {
  await recordRuns(page)
})

const SET_VALUES = 'c6daead1-e71e-404d-a20c-ccd481b87150'
const SET_NAN = '227b05fb-8b17-4b3c-ac44-f6a1334dae41'
const AFTER_NAN = '40011554-2faa-4dff-95bb-e41f42f286d9'

type Fixture = { name: string; workflow: { nodes: Array<Record<string, any>> }; [key: string]: unknown }

function loadFixture(): Fixture {
  return JSON.parse(fs.readFileSync(path.join(__dirname, 'fixture-setter.json'), 'utf-8')) as Fixture
}

/** The fixture with the first Setter holding one literal row `name` = `value`, typed by its declared variable. */
function withLiteralRow(name: string, value: string): Fixture {
  const fixture = loadFixture()
  fixture.name = `zz-11541-s9-setter-row-${runToken()}`
  const setter = fixture.workflow.nodes.find((node) => node.id === SET_VALUES)!
  setter.data.expressionFields = []
  setter.data.config.values.variables = { [name]: value }
  return fixture
}

test.describe('V-NUMBER-SETTER: Variable Setter rows and the one number rule', () => {
  test('a literal row that does not fit its variable is refused at Save and shows its message in the window', async ({
    page,
    request,
  }) => {
    await ensureEnvironment(request)
    const cases: Array<[string, string, string, string]> = [
      ['n', 'integer', ' 30 ', "Value for variable 'n' is not a valid integer"],
      ['n', 'integer', 'abc', "Value for variable 'n' is not a valid integer"],
      ['n', 'integer', '1.5', "Value for variable 'n' is not a valid integer"],
      ['ratio', 'float', '1e5', "Value for variable 'ratio' is not a valid float"],
    ]
    for (const [name, type, value, message] of cases) {
      await test.step(`1. ${JSON.stringify(value)} for the ${type} ${name} is refused at Save`, async () => {
        const refusal = await refusalOf(
          await request.post(`${BACKEND_URL}/tests`, { data: withLiteralRow(name, value) }),
          `POST /tests with the row ${name} = ${JSON.stringify(value)}`,
        )
        expect(messagesOf(refusal, 'INVALID_VARIABLE_VALUE')).toEqual([message])
      })
    }

    const stored = await importExpectingErrors(page, withLiteralRow('n', ' 30 '), { context: 'load' })
    try {
      await test.step('2. the stored row " 30 " is dropped at open, and the box names what it holds and holds Save', async () => {
        const sheet = await openBlockSheet(page, SET_VALUES)
        const nameBox = sheet.locator('[data-testid="varset-name-input-0"]')
        await expect(nameBox).toHaveValue('n')
        const box = sheet.locator('[data-testid="param-input-varset-value-0"]')
        const message = sheet.locator('[data-testid="param-error-varset-value-0"]')
        const save = sheet.getByRole('button', { name: 'Save', exact: true })
        // A stored literal that does not fit the declared type is dropped when the window opens.
        await expect(box).toHaveValue('')
        // The emptied value shows its error once it is left (FIELDERR-3).
        await box.focus()
        await box.blur()
        await expect(sheet.locator('p[role="alert"]')).toHaveText(['Value is required'])
        await expect(save).toBeDisabled()
        await typeKeys(box, '-')
        await expect(message).toHaveText('Enter a valid integer value')
        await expect(save).toBeDisabled()
        await typeKeys(box, '30')
        await expect(message).toHaveCount(0)
        await expect(save).toBeEnabled()
      })
    } finally {
      await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
      await request.delete(`${BACKEND_URL}/tests/${stored.testId}`).catch(() => undefined)
    }
  })

  test('an Expression row sets an exact 20-digit integer, and one that yields NaN fails its Block', async ({
    page,
    request,
  }) => {
    const testId = await importValidateAndNavigate(page, loadFixture())
    try {
      const status = await startRun(page)
      const { verdict, logs } = await finishRunAnyVerdict(page, status, 'setter-done')

      await test.step('3. the literal 30 and the exact 20-digit expression are set', async () => {
        expect(logs).toContain('n=30 big=12345678901234567890 next=12345678901234567891')
        const variables = await getSessionVariables(page, await getActiveSessionId(page))
        expect(variables.n.value).toBe(30)
        expect(String(variables.big.value)).toBe('12345678901234567890')
      })

      await test.step('4. the NaN expression fails its Block by name and nothing after it runs', async () => {
        expect(verdict, 'the run fails at the NaN Block').toBe('failed')
        await expect
          .poll(async () => (await runEntries(page)).filter((entry) => entry.level === 'ERROR').map((entry) => entry.message))
          .toContain("Block 'Set NaN' failed: Variable 'ratio': cannot convert nan to float")
        await expectNodeStatus(page, SET_NAN, 'failed')
        expect(logs).not.toContain('after-nan')
        await expect(page.locator(`[data-testid="workflow-node-${AFTER_NAN}"]`)).not.toHaveAttribute(
          'data-execution-status',
          'success',
        )
        const variables = await getSessionVariables(page, await getActiveSessionId(page))
        expect(String(variables.ratio.value), 'no NaN is stored').toBe('0.5')
      })
    } finally {
      await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
      await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
    }
  })
})
