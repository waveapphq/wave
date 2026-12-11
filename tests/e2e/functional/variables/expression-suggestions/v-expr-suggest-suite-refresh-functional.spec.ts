/** V-EXPR-SUGGEST-SUITE-REFRESH: suite and regression variable suggestions follow a save made in the same tab (REQ-3.1.3.13). */

import { randomUUID } from 'node:crypto'
import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL } from '../../../helpers/config'
import { entityVariableRow, saveVariablesDialog, variablesDialog } from '../../../helpers/entity-variables'
import { openTest } from '../../../helpers/fn-seed'
import { openBlockSheet } from '../../../helpers/workbench'
import { LOG_ID, closeList, expectList, listLabels, messageEditor, retype, seedFixture } from './suggest-helpers'

type Namespace = 'suite' | 'regression'

/** The variable names the list offers after `<namespace>.`, read without that prefix. */
async function namesOffered(page: Page, editor: Locator, namespace: Namespace): Promise<string[]> {
  await retype(page, editor, `${namespace}.`)
  await expectList(page, `after ${namespace}.`)
  const labels = await listLabels(page)
  await closeList(page)
  return labels.map((label) => label.replace(new RegExp(`^${namespace}\\.`), ''))
}

/** Open an entity from its list page, reached through the sidebar in the same tab. */
async function openFromSidebar(page: Page, link: string, name: string, detailTestId: string): Promise<void> {
  await page.getByRole('link', { name: link, exact: true }).click()
  const search = page.locator('[data-testid="search-input"] input').first()
  await search.fill(name)
  await page.getByText(name, { exact: true }).first().click()
  await expect(page.locator(`[data-testid="${detailTestId}"]`)).toBeVisible({ timeout: 15_000 })
}

/** Cancel the Block window without its typed change. */
async function discardBlockSheet(page: Page, sheet: Locator): Promise<void> {
  await sheet.getByRole('button', { name: 'Cancel', exact: true }).last().click()
  const question = page.locator('[data-testid="unsaved-changes-dialog"]')
  await expect(async () => {
    if (await question.isVisible()) await question.locator('[data-testid="unsaved-close"]').click()
    await expect(sheet).toHaveCount(0, { timeout: 1_000 })
  }).toPass({ timeout: 15_000 })
}

test.describe('V-EXPR-SUGGEST-SUITE-REFRESH: a suite save in the same tab reaches the Workbench list', () => {
  test('a renamed suite variable shows under its new name and its old name is gone', async ({ page, request }) => {
    const suiteName = `zz-expr-suggest-suite-${Date.now()}-${randomUUID().slice(0, 6)}`
    const suiteResp = await request.post(`${BACKEND_URL}/suites`, {
      data: { name: suiteName, description: 'Suite variable suggestions' },
    })
    expect(suiteResp.ok(), `POST /suites: ${suiteResp.status()}`).toBeTruthy()
    const suiteId = String((await suiteResp.json()).data.id)
    const testId = await seedFixture(request, 'suite-refresh')
    try {
      const varsResp = await request.put(`${BACKEND_URL}/suites/${suiteId}/variables`, {
        data: {
          api_host: { type: 'string', value: 'localhost' },
          max_retries: { type: 'integer', value: 3 },
        },
      })
      expect(varsResp.ok(), `PUT /suites/${suiteId}/variables: ${varsResp.status()}`).toBeTruthy()
      const addResp = await request.post(`${BACKEND_URL}/suites/${suiteId}/tests`, { data: { test_id: testId } })
      expect(addResp.ok(), `POST /suites/${suiteId}/tests: ${addResp.status()}`).toBeTruthy()

      await test.step('the Workbench offers the suite variables as seeded', async () => {
        await openTest(page, testId)
        const sheet = await openBlockSheet(page, LOG_ID)
        const offered = await namesOffered(page, messageEditor(sheet), 'suite')
        expect(offered).toEqual(expect.arrayContaining(['api_host', 'max_retries']))
        await discardBlockSheet(page, sheet)
      })

      await test.step('the suite variable is renamed and saved from the Suites page, reached in the same tab', async () => {
        await openFromSidebar(page, 'Suites', suiteName, 'suite-detail-page')
        await page.locator('[data-testid="edit-variables-btn"]').click()
        const dialog = variablesDialog(page)
        await expect(dialog).toBeVisible({ timeout: 10_000 })
        const row = await entityVariableRow(dialog, 'api_host')
        await row.locator('[data-testid="variable-name-input"]').fill('zone')
        await saveVariablesDialog(dialog)
        const stored = await request.get(`${BACKEND_URL}/suites/${suiteId}/variables`)
        const body = JSON.stringify(await stored.json())
        expect(body, 'the suite holds the new name').toContain('"zone"')
        expect(body, 'the suite no longer holds the old name').not.toContain('"api_host"')
      })

      await test.step('back in the Workbench, the list shows the new name and not the old one', async () => {
        await page.getByRole('link', { name: 'Workbench', exact: true }).click()
        await waitForCanvasLoad(page)
        const sheet = await openBlockSheet(page, LOG_ID)
        const offered = await namesOffered(page, messageEditor(sheet), 'suite')
        expect(offered, 'the renamed variable shows under its new name').toContain('zone')
        expect(offered, 'the unchanged variable stays').toContain('max_retries')
        expect(offered, 'the old name is gone').not.toContain('api_host')
        await discardBlockSheet(page, sheet)
      })
    } finally {
      await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
      await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
      await request.delete(`${BACKEND_URL}/suites/${suiteId}`).catch(() => undefined)
    }
  })

  test('a renamed and a removed regression variable leave the list, and the new name shows', async ({ page, request }) => {
    const token = `${Date.now()}-${randomUUID().slice(0, 6)}`
    const suiteName = `zz-expr-suggest-reg-suite-${token}`
    const regressionName = `zz-expr-suggest-regression-${token}`
    const suiteResp = await request.post(`${BACKEND_URL}/suites`, {
      data: { name: suiteName, description: 'Regression variable suggestions' },
    })
    expect(suiteResp.ok(), `POST /suites: ${suiteResp.status()}`).toBeTruthy()
    const suiteId = String((await suiteResp.json()).data.id)
    const regressionResp = await request.post(`${BACKEND_URL}/regressions`, { data: { name: regressionName } })
    expect(regressionResp.ok(), `POST /regressions: ${regressionResp.status()}`).toBeTruthy()
    const regressionId = String((await regressionResp.json()).data.id)
    const testId = await seedFixture(request, 'regression-refresh')
    try {
      const regUpdate = await request.put(`${BACKEND_URL}/regressions/${regressionId}`, {
        data: {
          suites: [suiteId],
          variables: {
            reg_env: { type: 'string', value: 'staging' },
            reg_region: { type: 'string', value: 'eu' },
            reg_timeout: { type: 'integer', value: 30 },
          },
        },
      })
      expect(regUpdate.ok(), `PUT /regressions/${regressionId}: ${regUpdate.status()}`).toBeTruthy()
      const addResp = await request.post(`${BACKEND_URL}/suites/${suiteId}/tests`, { data: { test_id: testId } })
      expect(addResp.ok(), `POST /suites/${suiteId}/tests: ${addResp.status()}`).toBeTruthy()

      await test.step('the Workbench offers the regression variables as seeded', async () => {
        await openTest(page, testId)
        const sheet = await openBlockSheet(page, LOG_ID)
        const offered = await namesOffered(page, messageEditor(sheet), 'regression')
        expect(offered).toEqual(expect.arrayContaining(['reg_env', 'reg_region', 'reg_timeout']))
        await discardBlockSheet(page, sheet)
      })

      await test.step('one regression variable is renamed and one removed, saved from the Regressions page in the same tab', async () => {
        await openFromSidebar(page, 'Regressions', regressionName, 'regression-detail-page')
        await page.locator('[data-testid="edit-variables-btn"]').click()
        const dialog = variablesDialog(page)
        await expect(dialog).toBeVisible({ timeout: 10_000 })
        const renamed = await entityVariableRow(dialog, 'reg_env')
        await renamed.locator('[data-testid="variable-name-input"]').fill('reg_stage')
        const removed = await entityVariableRow(dialog, 'reg_region')
        await removed.locator('[data-testid="variable-delete-btn"]').click()
        await saveVariablesDialog(dialog)
        const stored = await request.get(`${BACKEND_URL}/regressions/${regressionId}`)
        const body = JSON.stringify(await stored.json())
        expect(body, 'the regression holds the new name').toContain('"reg_stage"')
        expect(body, 'the regression no longer holds the renamed name').not.toContain('"reg_env"')
        expect(body, 'the regression no longer holds the removed name').not.toContain('"reg_region"')
      })

      await test.step('back in the Workbench, the list shows the new name and neither old one', async () => {
        await page.getByRole('link', { name: 'Workbench', exact: true }).click()
        await waitForCanvasLoad(page)
        const sheet = await openBlockSheet(page, LOG_ID)
        const offered = await namesOffered(page, messageEditor(sheet), 'regression')
        expect(offered, 'the renamed variable is gone under its old name').not.toContain('reg_env')
        expect(offered, 'the removed variable is gone').not.toContain('reg_region')
        expect(offered, 'the renamed variable shows under its new name').toContain('reg_stage')
        expect(offered, 'the unchanged variable stays').toContain('reg_timeout')
        await discardBlockSheet(page, sheet)
      })
    } finally {
      await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
      await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
      await request.delete(`${BACKEND_URL}/regressions/${regressionId}`).catch(() => undefined)
      await request.delete(`${BACKEND_URL}/suites/${suiteId}`).catch(() => undefined)
    }
  })

  test("a save of one suite keeps the other suite's variable names in the list", async ({ page, request }) => {
    const token = `${Date.now()}-${randomUUID().slice(0, 6)}`
    const savedName = `zz-expr-suggest-two-suites-a-${token}`
    const otherName = `zz-expr-suggest-two-suites-b-${token}`
    const suiteIds: string[] = []
    for (const name of [savedName, otherName]) {
      const resp = await request.post(`${BACKEND_URL}/suites`, { data: { name, description: 'Two suite variable suggestions' } })
      expect(resp.ok(), `POST /suites: ${resp.status()}`).toBeTruthy()
      suiteIds.push(String((await resp.json()).data.id))
    }
    const [savedId, otherId] = suiteIds
    const testId = await seedFixture(request, 'two-suites-refresh')
    try {
      for (const [suiteId, variables] of [
        [savedId, { a_host: { type: 'string', value: 'localhost' } }],
        [otherId, { b_user: { type: 'string', value: 'admin' } }],
      ] as const) {
        const varsResp = await request.put(`${BACKEND_URL}/suites/${suiteId}/variables`, { data: variables })
        expect(varsResp.ok(), `PUT /suites/${suiteId}/variables: ${varsResp.status()}`).toBeTruthy()
        const addResp = await request.post(`${BACKEND_URL}/suites/${suiteId}/tests`, { data: { test_id: testId } })
        expect(addResp.ok(), `POST /suites/${suiteId}/tests: ${addResp.status()}`).toBeTruthy()
      }

      await test.step('the Workbench offers the variables of both suites as seeded', async () => {
        await openTest(page, testId)
        const sheet = await openBlockSheet(page, LOG_ID)
        const offered = await namesOffered(page, messageEditor(sheet), 'suite')
        expect(offered).toEqual(expect.arrayContaining(['a_host', 'b_user']))
        await discardBlockSheet(page, sheet)
      })

      await test.step('one suite variable is renamed and saved from the Suites page, reached in the same tab', async () => {
        await openFromSidebar(page, 'Suites', savedName, 'suite-detail-page')
        await page.locator('[data-testid="edit-variables-btn"]').click()
        const dialog = variablesDialog(page)
        await expect(dialog).toBeVisible({ timeout: 10_000 })
        const row = await entityVariableRow(dialog, 'a_host')
        await row.locator('[data-testid="variable-name-input"]').fill('a_zone')
        await saveVariablesDialog(dialog)
        const stored = JSON.stringify(await (await request.get(`${BACKEND_URL}/suites/${savedId}/variables`)).json())
        expect(stored, 'the saved suite holds the new name').toContain('"a_zone"')
        const other = JSON.stringify(await (await request.get(`${BACKEND_URL}/suites/${otherId}/variables`)).json())
        expect(other, 'the other suite still holds its variable').toContain('"b_user"')
      })

      await test.step("back in the Workbench, the list shows the new name and the other suite's variable", async () => {
        await page.getByRole('link', { name: 'Workbench', exact: true }).click()
        await waitForCanvasLoad(page)
        const sheet = await openBlockSheet(page, LOG_ID)
        const offered = await namesOffered(page, messageEditor(sheet), 'suite')
        expect(offered, "the other suite's variable stays").toContain('b_user')
        expect(offered, 'the renamed variable shows under its new name').toContain('a_zone')
        expect(offered, 'the old name is gone').not.toContain('a_host')
        await discardBlockSheet(page, sheet)
      })
    } finally {
      await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
      await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
      for (const suiteId of suiteIds) await request.delete(`${BACKEND_URL}/suites/${suiteId}`).catch(() => undefined)
    }
  })

  test("a save of one regression keeps the other regression's variable names in the list", async ({ page, request }) => {
    const token = `${Date.now()}-${randomUUID().slice(0, 6)}`
    const suiteName = `zz-expr-suggest-two-regs-suite-${token}`
    const savedName = `zz-expr-suggest-two-regs-a-${token}`
    const otherName = `zz-expr-suggest-two-regs-b-${token}`
    const suiteResp = await request.post(`${BACKEND_URL}/suites`, {
      data: { name: suiteName, description: 'Two regression variable suggestions' },
    })
    expect(suiteResp.ok(), `POST /suites: ${suiteResp.status()}`).toBeTruthy()
    const suiteId = String((await suiteResp.json()).data.id)
    const regressionIds: string[] = []
    for (const name of [savedName, otherName]) {
      const resp = await request.post(`${BACKEND_URL}/regressions`, { data: { name } })
      expect(resp.ok(), `POST /regressions: ${resp.status()}`).toBeTruthy()
      regressionIds.push(String((await resp.json()).data.id))
    }
    const [savedId, otherId] = regressionIds
    const testId = await seedFixture(request, 'two-regressions-refresh')
    try {
      for (const [regressionId, variables] of [
        [savedId, { ra_env: { type: 'string', value: 'staging' } }],
        [otherId, { rb_zone: { type: 'string', value: 'eu' } }],
      ] as const) {
        const update = await request.put(`${BACKEND_URL}/regressions/${regressionId}`, {
          data: { suites: [suiteId], variables },
        })
        expect(update.ok(), `PUT /regressions/${regressionId}: ${update.status()}`).toBeTruthy()
      }
      const addResp = await request.post(`${BACKEND_URL}/suites/${suiteId}/tests`, { data: { test_id: testId } })
      expect(addResp.ok(), `POST /suites/${suiteId}/tests: ${addResp.status()}`).toBeTruthy()

      await test.step('the Workbench offers the variables of both regressions as seeded', async () => {
        await openTest(page, testId)
        const sheet = await openBlockSheet(page, LOG_ID)
        const offered = await namesOffered(page, messageEditor(sheet), 'regression')
        expect(offered).toEqual(expect.arrayContaining(['ra_env', 'rb_zone']))
        await discardBlockSheet(page, sheet)
      })

      await test.step('one regression variable is renamed and saved from the Regressions page, reached in the same tab', async () => {
        await openFromSidebar(page, 'Regressions', savedName, 'regression-detail-page')
        await page.locator('[data-testid="edit-variables-btn"]').click()
        const dialog = variablesDialog(page)
        await expect(dialog).toBeVisible({ timeout: 10_000 })
        const row = await entityVariableRow(dialog, 'ra_env')
        await row.locator('[data-testid="variable-name-input"]').fill('ra_stage')
        await saveVariablesDialog(dialog)
        const stored = JSON.stringify(await (await request.get(`${BACKEND_URL}/regressions/${savedId}`)).json())
        expect(stored, 'the saved regression holds the new name').toContain('"ra_stage"')
        const other = JSON.stringify(await (await request.get(`${BACKEND_URL}/regressions/${otherId}`)).json())
        expect(other, 'the other regression still holds its variable').toContain('"rb_zone"')
      })

      await test.step("back in the Workbench, the list shows the new name and the other regression's variable", async () => {
        await page.getByRole('link', { name: 'Workbench', exact: true }).click()
        await waitForCanvasLoad(page)
        const sheet = await openBlockSheet(page, LOG_ID)
        const offered = await namesOffered(page, messageEditor(sheet), 'regression')
        expect(offered, "the other regression's variable stays").toContain('rb_zone')
        expect(offered, 'the renamed variable shows under its new name').toContain('ra_stage')
        expect(offered, 'the old name is gone').not.toContain('ra_env')
        await discardBlockSheet(page, sheet)
      })
    } finally {
      await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
      await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
      for (const regressionId of regressionIds) {
        await request.delete(`${BACKEND_URL}/regressions/${regressionId}`).catch(() => undefined)
      }
      await request.delete(`${BACKEND_URL}/suites/${suiteId}`).catch(() => undefined)
    }
  })
})
