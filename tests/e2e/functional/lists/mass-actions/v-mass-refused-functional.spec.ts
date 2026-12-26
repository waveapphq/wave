/** V-MASS-REFUSED: a mass Delete or Duplicate that refused items names each one with its reason, and does the rest (REQ-5.2.1.35). */

import { randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { publishLibraryFunction } from '../../../helpers/fn-seed'
import { chooseMassAction, confirmWindow, rowOf, selectRows, tableRows } from '../../../helpers/list-page'
import { seedBoundTest, seedProfile } from '../../../helpers/profiles'
import { seedFinishedRun } from '../../../helpers/seed-execution'
import { openToasts, toastWith } from '../../../helpers/toasts'
import {
  deleteEntities,
  e2eEnvironmentId,
  executionsOf,
  seedHoldTest,
  seedQuickTest,
  seedRegression,
  seedSuite,
  startTrackedRun,
  stopRunsOf,
  uniqueName,
} from '../../../helpers/tracked-run'
import { holdsFor } from '../../../helpers/workbench'

const HOLD_MS = 60_000

interface Item {
  id: string
  name: string
}

interface MassList {
  /** The plural the toast counts in. */
  noun: 'tests' | 'suites' | 'regressions' | 'functions' | 'profiles' | 'environments' | 'executions'
  route: string
  make: (request: APIRequestContext, name: string) => Promise<string>
  /** An item the server refuses to delete, and why. */
  refused?: { reason: string; make: (request: APIRequestContext, name: string) => Promise<string> }
  duplicates: boolean
}

let anchorTest = ''
const holds: string[] = []
const madeTests: string[] = []

/** Hold a run open, so its Test, Suite, Regression or run cannot be deleted; returns the Test and the run. */
async function holdRun(
  request: APIRequestContext,
  name: string,
  type: 'test' | 'suite' | 'regression',
): Promise<{ id: string; run: string }> {
  const hold = await seedHoldTest(request, type === 'test' ? name : uniqueName('zz-mass-refused held'), HOLD_MS)
  madeTests.push(hold)
  let id = hold
  if (type === 'suite') id = await seedSuite(request, name, [hold])
  if (type === 'regression') {
    const suite = await seedSuite(request, uniqueName('zz-mass-refused held suite'), [hold])
    id = await seedRegression(request, name, [suite])
  }
  holds.push(id)
  return { id, run: await startTrackedRun(request, type, id, await e2eEnvironmentId(request)) }
}

const RUNNING = 'running or paused'

const LISTS: MassList[] = [
  {
    noun: 'tests',
    route: '/tests',
    make: seedQuickTest,
    refused: { reason: RUNNING, make: async (request, name) => (await holdRun(request, name, 'test')).id },
    duplicates: true,
  },
  {
    noun: 'suites',
    route: '/suites',
    make: (request, name) => seedSuite(request, name, [anchorTest]),
    refused: { reason: RUNNING, make: async (request, name) => (await holdRun(request, name, 'suite')).id },
    duplicates: true,
  },
  {
    noun: 'regressions',
    route: '/regressions',
    make: (request, name) => seedRegression(request, name, []),
    refused: { reason: RUNNING, make: async (request, name) => (await holdRun(request, name, 'regression')).id },
    duplicates: true,
  },
  {
    noun: 'functions',
    route: '/functions',
    make: async (request, name) => (await publishLibraryFunction(request, { name })).functionId,
    duplicates: false,
  },
  {
    noun: 'profiles',
    route: '/profiles',
    make: makeProfile,
    refused: {
      reason: 'used by a Test',
      make: async (request, name) => {
        const id = await makeProfile(request, name)
        const binding = { profileId: id, profileName: name, profileType: 'custom', alias: 'held', fields: [{ name: 'user', type: 'string' }] }
        madeTests.push((await seedBoundTest(request, uniqueName('zz-mass-refused bound'), binding)).testId)
        return id
      },
    },
    duplicates: true,
  },
  {
    noun: 'environments',
    route: '/settings/environments',
    make: async (request, name) => {
      const resp = await request.post(`${BACKEND_URL}/environments/`, { data: { name, description: '' } })
      expect(resp.ok(), `POST /environments: ${resp.status()}`).toBeTruthy()
      return String((await resp.json()).data.id)
    },
    duplicates: true,
  },
  {
    noun: 'executions',
    route: '/executions',
    make: async (request, name) =>
      (await seedFinishedRun(request, { entityType: 'test', entityId: anchorTest, name, startedHoursAgo: 2, endedHoursAgo: 1 })).id,
    refused: { reason: RUNNING, make: async (request, name) => (await holdRun(request, name, 'test')).run },
    duplicates: false,
  },
]

async function makeProfile(request: APIRequestContext, name: string): Promise<string> {
  const config = { user: { type: 'string', secret: false, value: 'u' } }
  return (await seedProfile(request, { name, type: 'custom', config })).id
}

const entityUrl = (list: MassList, id: string): string => `${BACKEND_URL}/${list.noun}/${id}`

/** Delete an item as another person does, while it is selected here. */
async function removeElsewhere(request: APIRequestContext, list: MassList, item: Item): Promise<void> {
  const resp = await request.delete(`${entityUrl(list, item.id)}${list.noun === 'functions' ? '?cascade=true' : ''}`)
  expect(resp.ok(), `DELETE ${item.name}: ${resp.status()}`).toBeTruthy()
}

/** The ids of every stored item whose name holds the token. */
async function storedNames(request: APIRequestContext, list: MassList, token: string): Promise<string[]> {
  const resp = await request.get(`${BACKEND_URL}/${list.noun}?search=${encodeURIComponent(token)}&per_page=100`)
  expect(resp.ok(), `GET /${list.noun}: ${resp.status()}`).toBeTruthy()
  const data = (await resp.json()).data
  const rows = (Array.isArray(data) ? data : (data[list.noun] ?? [])) as Array<{ name: string }>
  return rows.map((row) => row.name).filter((name) => name.includes(token)).sort()
}

async function openNarrowed(page: Page, list: MassList, token: string, rows: number): Promise<void> {
  await page.goto(list.route)
  await expect(tableRows(page).first()).toBeVisible({ timeout: 15_000 })
  await page.getByTestId('search-input').locator('input').fill(token)
  await expect(tableRows(page), `the ${list.noun} list shows the seeded rows`).toHaveCount(rows)
}

async function answerDelete(page: Page): Promise<void> {
  await confirmWindow(page).getByRole('button', { name: /^Delete( All)?$/ }).click()
}

async function expectNothingSelected(page: Page): Promise<void> {
  await expect(page.locator('tr[data-row-id][data-selected="true"]'), 'the selection is cleared').toHaveCount(0)
  await expect(page.getByTestId('selection-counter').filter({ hasText: /[1-9]/ })).toHaveCount(0)
}

const quoted = (items: Item[]): string => items.map((item) => `"${item.name}"`).join(', ')

test.beforeAll(async ({ request }) => {
  anchorTest = await seedQuickTest(request, uniqueName('zz-mass-refused anchor'))
  madeTests.push(anchorTest)
})

test.afterEach(async ({ request }) => {
  await stopRunsOf(request, holds)
  for (const id of holds.splice(0)) {
    for (const run of await executionsOf(request, id).catch(() => [])) {
      await request.delete(`${BACKEND_URL}/executions/${run.id}`).catch(() => undefined)
    }
    await deleteEntities(request, { regressions: [id], suites: [id] })
  }
})

test.afterAll(async ({ request }) => {
  const leftSuites = ((await (await request.get(`${BACKEND_URL}/suites?search=zz-mass-refused&per_page=100`)).json()).data ?? []) as Array<{ id: string }>
  await deleteEntities(request, { suites: leftSuites.map((row) => row.id), tests: madeTests })
  for (const list of LISTS) {
    const resp = await request.get(`${BACKEND_URL}/${list.noun}?search=zz-mass-refused&per_page=100`)
    const rows = ((await resp.json().catch(() => null))?.data ?? []) as Array<{ id: string }>
    for (const row of Array.isArray(rows) ? rows : []) {
      await request.delete(`${entityUrl(list, row.id)}${list.noun === 'functions' ? '?cascade=true' : ''}`).catch(() => undefined)
    }
  }
})

test.describe('V-MASS-REFUSED: what a mass Delete refused', () => {
  for (const list of LISTS) {
    test(`the ${list.noun} list names each refused item once, grouped by reason, and deletes the rest`, async ({ page, request }) => {
      // A Function name holds at most 32 characters.
      const token = `zz-mass-refused ${randomUUID().slice(0, 8)}`
      const item = async (label: string, make = list.make): Promise<Item> => ({ name: `${token} ${label}`, id: await make(request, `${token} ${label}`) })
      const landed = [await item('a one')]
      const held = list.refused ? [await item('b held', list.refused.make)] : []
      const gone = [await item('c gone'), await item('d gone')]
      landed.push(await item('e last'))
      const all = [landed[0], ...held, ...gone, landed[1]]

      await openNarrowed(page, list, token, all.length)
      await selectRows(page, all.map((entry) => entry.id))
      for (const entry of gone) await removeElsewhere(request, list, entry)
      await chooseMassAction(page, 'Delete')
      await expect(confirmWindow(page), 'a mass delete asks first').toBeVisible()
      await answerDelete(page)

      const toast = toastWith(page, 'Delete Failed')
      const heldPart = held.map((entry) => `"${entry.name}" (${list.refused!.reason}), `).join('')
      const text = `2 of ${all.length} ${list.noun} were deleted. Not deleted: ${heldPart}${quoted(gone)} (not found).`
      await expect(toast.getByText(text, { exact: true }), 'the toast counts what landed and names the refused').toBeVisible()
      await expect(toast.getByText('Delete Failed', { exact: true })).toBeVisible()
      await expect(toast.locator('[data-toast-icon="error"]')).toHaveCount(1)
      await expect(openToasts(page), 'one toast').toHaveCount(1)

      await expectNothingSelected(page)
      for (const entry of landed) await expect(rowOf(page, entry.id), 'a deleted row is gone').toHaveCount(0)
      for (const entry of held) await expect(rowOf(page, entry.id), 'a refused row stays').toBeVisible()
      expect(await storedNames(request, list, token), 'only the refused ones are left').toEqual(held.map((entry) => entry.name))
    })
  }

  test('a delete that refused every item says 0 of 2, and the toast stays until it is closed', async ({ page, request }) => {
    const list = LISTS.find((entry) => entry.noun === 'suites')!
    const token = uniqueName('zz-mass-refused all')
    const gone: Item[] = []
    for (const label of ['a', 'b']) gone.push({ name: `${token} ${label}`, id: await list.make(request, `${token} ${label}`) })
    await openNarrowed(page, list, token, 2)
    await selectRows(page, gone.map((entry) => entry.id))
    for (const entry of gone) await removeElsewhere(request, list, entry)
    await chooseMassAction(page, 'Delete')
    await answerDelete(page)
    const toast = toastWith(page, `0 of 2 suites were deleted. Not deleted: ${quoted(gone)} (not found).`)
    await expect(toast, 'the toast counts none').toHaveCount(1)
    await holdsFor(page, 8_000, async () => {
      expect(await toast.count(), 'the toast stays').toBe(1)
    })
    await toast.getByRole('button', { name: 'Dismiss notification', exact: true }).click()
    await expect(toast).toHaveCount(0)
  })
})

test.describe('V-MASS-REFUSED: what a mass Duplicate refused', () => {
  for (const list of LISTS.filter((entry) => entry.duplicates)) {
    test(`the ${list.noun} list names each refused item and duplicates the rest`, async ({ page, request }) => {
      const token = uniqueName(`zz-mass-refused copy ${list.noun}`)
      const items: Item[] = []
      for (const label of ['a one', 'b gone', 'c gone', 'd last']) {
        items.push({ name: `${token} ${label}`, id: await list.make(request, `${token} ${label}`) })
      }
      const gone = items.slice(1, 3)
      await openNarrowed(page, list, token, items.length)
      await selectRows(page, items.map((entry) => entry.id))
      for (const entry of gone) await removeElsewhere(request, list, entry)
      await chooseMassAction(page, 'Duplicate')

      const toast = toastWith(page, 'Duplicate Failed')
      const text = `2 of 4 ${list.noun} were duplicated. Not duplicated: ${quoted(gone)} (not found).`
      await expect(toast.getByText(text, { exact: true }), 'the toast counts what landed and names the refused').toBeVisible()
      await expect(toast.getByText('Duplicate Failed', { exact: true })).toBeVisible()
      await expect(openToasts(page), 'one toast').toHaveCount(1)
      await expectNothingSelected(page)
      await expect(tableRows(page), 'the list holds the two and their copies').toHaveCount(4)
      expect(await storedNames(request, list, token)).toHaveLength(4)
    })
  }
})
