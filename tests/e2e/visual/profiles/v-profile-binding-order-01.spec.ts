/** V-PROFILE-BINDING-ORDER-01: the Profile binding window shows Add Profile, a divider, then Bound Profiles (PROFILE-15). */

import { randomUUID } from 'node:crypto'
import { test, expect, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../helpers/config'
import { pluginBlock } from '../../helpers/fn-block'
import { createValidTest, openTest } from '../../helpers/fn-seed'
import { seedProfile } from '../../helpers/profiles'
import { deleteEntities } from '../../helpers/tracked-run'
import { openBlockSheet } from '../../helpers/workbench'

const STAMP = randomUUID().slice(0, 8)
const BILLING = `zz-binding ${STAMP} billing`
const ORDERS = `zz-binding ${STAMP} orders`
const HTTP = 'send-request'

let seeded: { testId: string; profileIds: string[] }

const addButton = (sheet: Locator, name: string): Locator => sheet.getByRole('button', { name: `Add ${name}`, exact: true })
const removeButton = (sheet: Locator, name: string): Locator => sheet.getByRole('button', { name: `Remove ${name}`, exact: true })
const heading = (sheet: Locator, name: string): Locator => sheet.getByRole('heading', { name, exact: true })

async function openBindingWindow(page: Page): Promise<Locator> {
  await openTest(page, seeded.testId)
  const block = await openBlockSheet(page, HTTP)
  await block.getByRole('button', { name: 'Profiles', exact: true }).click()
  const sheet = page.getByTestId('profile-binding-sheet')
  await expect(addButton(sheet, BILLING)).toBeVisible()
  await expect(addButton(sheet, ORDERS)).toBeVisible()
  return sheet
}

/** How many wide 1 px lines, whatever draws them, stand between the first Profile to add and the Bound Profiles title. */
async function linesUnderList(sheet: Locator): Promise<number> {
  const top = (await sheet.locator('[data-testid^="available-profile-"]').first().boundingBox())!
  const bottom = (await heading(sheet, 'Bound Profiles').boundingBox())!
  return sheet.evaluate(
    (root, range) => {
      const drawnColor = (color: string): boolean => color !== 'transparent' && !/[,/]\s*0\)$/.test(color)
      const lines = new Set<number>()
      for (const el of root.querySelectorAll('*')) {
        const box = el.getBoundingClientRect()
        const style = getComputedStyle(el)
        if (box.width < root.getBoundingClientRect().width / 2) continue
        const ys: number[] = []
        if (box.height > 0 && box.height <= 2 && drawnColor(style.backgroundColor)) ys.push(box.top)
        if (style.borderTopStyle === 'solid' && Number.parseFloat(style.borderTopWidth) >= 1 && drawnColor(style.borderTopColor)) ys.push(box.top)
        if (style.borderBottomStyle === 'solid' && Number.parseFloat(style.borderBottomWidth) >= 1 && drawnColor(style.borderBottomColor))
          ys.push(box.bottom - 1)
        for (const y of ys) if (y >= range.from - 1 && y <= range.to) lines.add(Math.round(y))
      }
      return lines.size
    },
    { from: top.y + top.height, to: bottom.y },
  )
}

test.beforeAll(async ({ request }) => {
  const profileIds: string[] = []
  for (const name of [BILLING, ORDERS]) {
    profileIds.push((await seedProfile(request, { name, type: 'http', config: { base_url: 'http://service.example.test' } })).id)
  }
  const testId = await createValidTest(request, {
    name: `zz-binding ${STAMP} test`,
    nodes: [
      pluginBlock(HTTP, 'Send the request', 'http-client', 'network', {
        values: { url: 'http://service.example.test', method: 'GET', response_mode: 'body' },
      }),
    ],
    edges: [{ id: 'e-start-http', source: 'start-node', target: HTTP }],
  })
  seeded = { testId, profileIds }
})

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  await deleteEntities(request, { tests: [seeded.testId] })
  for (const id of seeded.profileIds) await request.delete(`${BACKEND_URL}/profiles/${id}`)
})

test.describe('V-PROFILE-BINDING-ORDER-01: the sections of the Profile binding window', () => {
  test('with no Profile bound: Add Profile, a divider, Bound Profiles with its empty text', async ({ page }) => {
    const sheet = await openBindingWindow(page)
    const empty = sheet.getByText('No profiles bound', { exact: true })
    await expect(empty).toBeVisible()

    await expect(sheet.getByRole('heading')).toHaveText(['Profiles', 'Add Profile', 'Bound Profiles'])
    expect(await linesUnderList(sheet), 'one divider between the sections').toBe(1)
    expect((await empty.boundingBox())!.y, 'the empty text stands under Bound Profiles').toBeGreaterThan(
      (await heading(sheet, 'Bound Profiles').boundingBox())!.y,
    )
  })

  test('a bound Profile goes under Bound Profiles, below the divider', async ({ page }) => {
    const sheet = await openBindingWindow(page)
    await addButton(sheet, BILLING).click()
    await expect(removeButton(sheet, BILLING)).toBeVisible()
    await expect(addButton(sheet, BILLING), 'a bound Profile can no longer be added').toHaveCount(0)
    await expect(sheet.getByText('No profiles bound', { exact: true })).toHaveCount(0)

    await expect(sheet.getByRole('heading')).toHaveText(['Profiles', 'Add Profile', 'Bound Profiles'])
    expect(await linesUnderList(sheet), 'one divider between the sections').toBe(1)
    expect((await removeButton(sheet, BILLING).boundingBox())!.y, 'the bound Profile stands under Bound Profiles').toBeGreaterThan(
      (await heading(sheet, 'Bound Profiles').boundingBox())!.y,
    )
  })
})
