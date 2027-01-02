/** V-SUITE-DETAIL-TAGS: a Suite's Test rows carry the Tests' tags, the tag filter matches any picked tag, and the sidebar's edit buttons have names (REQ-5.2.1.36, REQ-5.2.1.32). */

import { randomUUID } from 'node:crypto'
import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { deleteEntities, seedQuickTest, seedSuite, uniqueName } from '../../../helpers/tracked-run'

const PREFIX = 'zz-suite-detail-tags'
const STAMP = randomUUID().slice(0, 6)
const TAG_A = `zz-st-alpha-${STAMP}`
const TAG_B = `zz-st-beta-${STAMP}`
const TAG_C = `zz-st-gamma-${STAMP}`

interface Seeded {
  tests: Array<{ id: string; tags: string[] }>
  suiteId: string
}

let seeded: Seeded

test.beforeAll(async ({ request }) => {
  const tests: Seeded['tests'] = []
  for (const tags of [[TAG_A], [TAG_B, TAG_C], [TAG_C]]) {
    tests.push({ id: await seedQuickTest(request, uniqueName(`${PREFIX} test`), tags), tags })
  }
  seeded = { tests, suiteId: await seedSuite(request, uniqueName(`${PREFIX} suite`), tests.map((entry) => entry.id)) }
})

test.afterAll(async ({ request }) => {
  await deleteEntities(request, { suites: [seeded.suiteId], tests: seeded.tests.map((entry) => entry.id) })
})

async function openSuite(page: Page): Promise<void> {
  await page.goto(`/suites/${seeded.suiteId}`)
  await expect(page.getByTestId('suite-detail-page')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('[data-testid="test-row"]'), 'the Suite shows its three Tests').toHaveCount(3)
}

const row = (page: Page, testId: string) => page.locator(`[data-testid="test-row"][data-row-id="${testId}"]`)

test('the edit buttons beside Details and Variables have names of their own and open their windows', async ({ page }) => {
  await openSuite(page)
  for (const [name, title] of [['Edit Details', 'Edit Suite Details'], ['Edit Variables', 'Edit Suite Variables']] as const) {
    const pencil = page.getByRole('button', { name, exact: true })
    await expect(pencil, `a button is named ${name}`).toBeVisible()
    await pencil.click()
    const win = page.getByRole('dialog', { name: title })
    await expect(win, `${name} opens its window`).toBeVisible()
    await win.getByTestId('edit-dialog-cancel').click()
    await expect(win).toHaveCount(0)
  }
})

test.describe('V-SUITE-DETAIL-TAGS: tags on a Suite\'s Test table', () => {
  test('the Tags column is off by default, offered in Columns, and shows each Test\'s tags', async ({ page }) => {
    await openSuite(page)
    await expect(page.getByTestId('test-tags'), 'the Tags column is off by default').toHaveCount(0)
    await page.getByTestId('columns-button').click()
    const tagsItem = page.getByRole('menuitemcheckbox', { name: 'Tags' })
    await expect(tagsItem, 'Columns offers Tags').toHaveAttribute('aria-checked', 'false')
    await tagsItem.click()
    await page.keyboard.press('Escape')
    for (const entry of seeded.tests) {
      const cell = row(page, entry.id).getByTestId('test-tags')
      for (const tag of entry.tags) await expect(cell, `the row shows ${tag}`).toContainText(tag)
    }
  })

  test('the tag filter offers the Tests\' tags, and two picked tags show the Tests with either', async ({ page }) => {
    await openSuite(page)
    await page.getByTestId('filter-tags').click()
    const options = page.getByRole('dialog').getByRole('option')
    await expect(options.filter({ hasText: TAG_A }), 'the filter offers the first tag').toHaveCount(1)
    await expect(options.filter({ hasText: TAG_B }), 'the filter offers the second tag').toHaveCount(1)
    await expect(options.filter({ hasText: TAG_C }), 'the filter offers the third tag').toHaveCount(1)

    await options.filter({ hasText: TAG_A }).click()
    await options.filter({ hasText: TAG_B }).click()
    await page.keyboard.press('Escape')
    await expect(row(page, seeded.tests[0].id), 'a Test with the first tag shows').toBeVisible()
    await expect(row(page, seeded.tests[1].id), 'a Test with the second tag shows').toBeVisible()
    await expect(row(page, seeded.tests[2].id), 'a Test with neither tag is filtered out').toHaveCount(0)
    await expect(page.locator('[data-testid="test-row"]')).toHaveCount(2)
  })
})
