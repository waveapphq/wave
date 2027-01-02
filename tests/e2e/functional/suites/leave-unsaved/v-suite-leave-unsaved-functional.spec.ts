/** V-SUITE-LEAVE-UNSAVED: leaving a Suite or Regression page with an unsaved list asks first (REQ-5.2.1.36, REQ-5.2.1.37). */

import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { addressOf, rowOf, tableRows } from '../../../helpers/list-page'
import {
  REGRESSION_PAGE,
  SUITE_PAGE,
  addMembers,
  editMembers,
  excludeMember,
  storedMembers,
  type MemberPage,
} from '../../../helpers/member-lists'
import { deleteEntities, seedQuickTest, seedRegression, seedSuite, uniqueName } from '../../../helpers/tracked-run'

const PREFIX = 'zz-leave-unsaved'

interface Named {
  id: string
  name: string
}

interface Seeded {
  /** The Suite or Regression the page shows. */
  id: string
  name: string
  first: Named
  second: Named
  /** Not in the list; adding it fits. */
  spare: Named
  /** Not in the list; its variables conflict with the ones the page has. */
  conflicting: Named
}

const made = { tests: [] as string[], suites: [] as string[], regressions: [] as string[] }

async function namedTest(request: APIRequestContext, label: string): Promise<Named> {
  const name = uniqueName(`${PREFIX} ${label}`)
  const id = await seedQuickTest(request, name)
  made.tests.push(id)
  return { id, name }
}

async function namedSuite(request: APIRequestContext, label: string, tests: string[]): Promise<Named> {
  const name = uniqueName(`${PREFIX} ${label}`)
  const id = await seedSuite(request, name, tests)
  made.suites.push(id)
  return { id, name }
}

/** Give a Suite the variable `shared` of one type; the other type conflicts with it. */
async function shareVariable(request: APIRequestContext, suiteId: string, type: 'string' | 'integer'): Promise<void> {
  const value = type === 'string' ? 'one' : 1
  const resp = await request.put(`${BACKEND_URL}/suites/${suiteId}/variables`, { data: { shared: { type, value } } })
  expect(resp.ok(), `PUT variables: ${resp.status()} ${await resp.text()}`).toBeTruthy()
}

async function seedFor(request: APIRequestContext, on: MemberPage): Promise<Seeded> {
  const [first, second, spare, conflicting] = await Promise.all(['first', 'second', 'spare', 'conflicting'].map((label) => namedTest(request, label)))
  if (on.what === 'Suite') {
    const suite = await namedSuite(request, 'suite', [first.id, second.id])
    await shareVariable(request, suite.id, 'string')
    const elsewhere = await namedSuite(request, 'elsewhere', [conflicting.id])
    await shareVariable(request, elsewhere.id, 'integer')
    return { ...suite, first, second, spare, conflicting }
  }
  const suites = {
    first: await namedSuite(request, 'suite one', [first.id]),
    second: await namedSuite(request, 'suite two', [second.id]),
    spare: await namedSuite(request, 'suite spare', [spare.id]),
    conflicting: await namedSuite(request, 'suite conflicting', [conflicting.id]),
  }
  await shareVariable(request, suites.first.id, 'string')
  await shareVariable(request, suites.conflicting.id, 'integer')
  const name = uniqueName(`${PREFIX} regression`)
  const id = await seedRegression(request, name, [suites.first.id, suites.second.id])
  made.regressions.push(id)
  return { id, name, ...suites }
}

test.afterAll(async ({ request }) => {
  await deleteEntities(request, made)
})

const question = (page: Page): Locator => page.getByTestId('leave-unsaved-dialog')
const answer = (page: Page, name: 'Cancel' | 'Discard' | 'Save'): Promise<void> =>
  question(page).getByRole('button', { name, exact: true }).click()

/** Come to the page from its list by a click, so the browser's Back stays inside WAVE. Gives the address the list opens it at. */
async function openPage(page: Page, on: MemberPage, s: Seeded): Promise<string> {
  await page.goto(`/${on.route}?search=${encodeURIComponent(s.name)}`)
  await rowOf(page, s.id).getByTestId(`${on.what.toLowerCase()}-name`).click()
  await expect(page.getByTestId(on.page)).toBeVisible()
  await expect(tableRows(page)).toHaveCount(2)
  const { pathname } = new URL(page.url())
  expect(pathname).toContain(`/${on.route}/${s.id}`)
  return pathname
}

const WAYS: Array<{ way: string; leave: (page: Page) => Promise<unknown>; lands: (on: MemberPage) => string }> = [
  { way: 'the browser Back', leave: (page) => page.evaluate(() => history.back()), lands: (on) => `${on.route}-page` },
  { way: 'the Back link', leave: (page) => page.getByTestId('detail-back-btn').click(), lands: (on) => `${on.route}-page` },
  {
    way: 'the menu',
    leave: (page) => page.getByTestId('sidebar').getByRole('link', { name: 'Dashboard', exact: true }).click(),
    lands: () => 'dashboard-page',
  },
]

for (const on of [SUITE_PAGE, REGRESSION_PAGE]) {
  test.describe(`V-SUITE-LEAVE-UNSAVED: a ${on.what} page with an unsaved list`, () => {
    for (const { way, leave, lands } of WAYS) {
      test(`${on.what} page: ${way} asks; Cancel stays with the edits and Discard leaves without them`, async ({ page, request }) => {
        const s = await seedFor(request, on)
        const opened = await openPage(page, on, s)
        await editMembers(page, on)
        await excludeMember(page, on, s.second.id)

        await leave(page)
        await expect(question(page), `${way} asks first`).toBeVisible()
        await expect(question(page).getByRole('heading', { name: 'Unsaved changes', exact: true })).toBeVisible()
        await expect(question(page)).toContainText('You have unsaved changes. What would you like to do?')
        for (const name of ['Cancel', 'Discard', 'Save']) {
          await expect(question(page).getByRole('button', { name, exact: true })).toBeVisible()
        }
        await answer(page, 'Cancel')
        await expect(question(page)).toHaveCount(0)
        await expect(page.getByTestId(on.save), 'edit mode stays').toBeVisible()
        await expect(tableRows(page), 'with the edit').toHaveCount(1)
        expect(new URL(page.url()).pathname).toBe(opened)

        await leave(page)
        await answer(page, 'Discard')
        await expect(page.getByTestId(lands(on)), 'Discard leaves').toBeVisible()
        expect(await storedMembers(request, on, s.id), 'and saves nothing').toEqual([s.first.id, s.second.id])
      })
    }

    test(`${on.what} page: Save saves the list and leaves`, async ({ page, request }) => {
      const s = await seedFor(request, on)
      await openPage(page, on, s)
      await editMembers(page, on)
      await addMembers(page, on, [s.spare])
      await excludeMember(page, on, s.first.id)
      await page.getByTestId('detail-back-btn').click()
      await expect(question(page), 'the Back link asks first').toBeVisible()
      await answer(page, 'Save')
      await expect(page.getByTestId(`${on.route}-page`), 'Save leaves').toBeVisible()
      expect(await storedMembers(request, on, s.id), 'the new list is saved').toEqual([s.second.id, s.spare.id])
    })

    test(`${on.what} page: Save with conflicting variables shows its own window, and the page stays with the edits`, async ({ page, request }) => {
      const s = await seedFor(request, on)
      const opened = await openPage(page, on, s)
      await editMembers(page, on)
      await addMembers(page, on, [s.spare, s.conflicting])
      await page.getByTestId('detail-back-btn').click()
      await expect(question(page), 'the Back link asks first').toBeVisible()
      await answer(page, 'Save')
      const conflicts = page.getByTestId('collision-resolution-modal')
      await expect(conflicts).toBeVisible()
      await expect(question(page), 'the question waits behind the window').toHaveCount(0)
      await page.getByTestId('collision-cancel').click()
      await expect(conflicts).toHaveCount(0)
      await expect(question(page)).toHaveCount(0)
      expect(new URL(page.url()).pathname, 'the page stays').toBe(opened)
      await expect(rowOf(page, s.conflicting.id), 'with the edits').toBeVisible()
      await expect(tableRows(page)).toHaveCount(4)
      expect(await storedMembers(request, on, s.id), 'nothing was saved').toEqual([s.first.id, s.second.id])
    })

    test(`${on.what} page: a search step on the same page and its Back ask nothing and keep the edits`, async ({ page, request }) => {
      const s = await seedFor(request, on)
      await openPage(page, on, s)
      await editMembers(page, on)
      await addMembers(page, on, [s.spare])
      const box = page.getByTestId('filters-section').getByRole('searchbox')
      await box.fill(s.first.name)
      await expect(tableRows(page)).toHaveCount(1)
      await expect.poll(() => addressOf(page, ['search']), { message: 'the search is a step' }).toEqual({ search: s.first.name })
      await expect(question(page)).toHaveCount(0)
      await page.goBack()
      await expect(tableRows(page), 'Back undoes the search and keeps the edit').toHaveCount(3)
      await expect(rowOf(page, s.spare.id)).toBeVisible()
      await expect(page.getByTestId(on.save)).toBeVisible()
      await expect(question(page)).toHaveCount(0)
    })

    test(`${on.what} page: edit mode with nothing changed, or changed back, asks nothing`, async ({ page, request }) => {
      const s = await seedFor(request, on)
      await openPage(page, on, s)
      await editMembers(page, on)
      await page.getByTestId('detail-back-btn').click()
      await expect(page.getByTestId(`${on.route}-page`)).toBeVisible()
      await expect(question(page)).toHaveCount(0)

      await openPage(page, on, s)
      await editMembers(page, on)
      await addMembers(page, on, [s.spare])
      await excludeMember(page, on, s.spare.id)
      await page.getByTestId('detail-back-btn').click()
      await expect(page.getByTestId(`${on.route}-page`)).toBeVisible()
      await expect(question(page)).toHaveCount(0)
    })
  })
}
