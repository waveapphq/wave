/** V-ACTION-FAILURE: a failed action reports in a toast where it was made, and the list or page stays (REQ-5.2.1.19). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { apiPathMatcher, failApiRoute } from '../../../helpers/api-route'
import { BACKEND_URL } from '../../../helpers/config'
import { addLibraryVersion, openTest, publishLibraryFunction, type SeededLibraryFunction } from '../../../helpers/fn-seed'
import { chooseMassAction, confirmDeleteAll, rowOf, selectRows, tableRows } from '../../../helpers/list-page'
import { REGRESSION_PAGE, SUITE_PAGE, editMembers, excludeMember, storedMembers } from '../../../helpers/member-lists'
import { seedProfile } from '../../../helpers/profiles'
import { seedFinishedRun } from '../../../helpers/seed-execution'
import { openToasts, toastWith } from '../../../helpers/toasts'
import {
  deleteEntities,
  e2eEnvironmentId,
  seedHoldTest,
  seedQuickTest,
  seedRegression,
  seedSuite,
  startTrackedRun,
  stopRunsOf,
  uniqueName,
} from '../../../helpers/tracked-run'
import { dragNodeBy } from '../../../helpers/workbench'

const REASON = 'The disk is full'
const PREFIX = 'zz-action-failure'

interface Named {
  id: string
  name: string
}

interface Seeded {
  test: Named
  otherTest: Named
  suite: Named
  regression: Named
  fn: SeededLibraryFunction
  profile: Named
  environment: Named
  run: Named
}

let s: Seeded

async function named(what: string, make: (name: string) => Promise<string>): Promise<Named> {
  const name = uniqueName(`${PREFIX} ${what}`)
  return { id: await make(name), name }
}

test.beforeAll(async ({ request }) => {
  const testOne = await named('test', (name) => seedQuickTest(request, name))
  const otherTest = await named('other', (name) => seedQuickTest(request, name))
  const suite = await named('suite', (name) => seedSuite(request, name, [testOne.id, otherTest.id]))
  const regression = await named('regression', (name) => seedRegression(request, name, [suite.id]))
  const fn = await publishLibraryFunction(request, { name: uniqueName('zz-fail fn') })
  await addLibraryVersion(request, fn, { sourceVersion: fn.version, targetVersion: '1.1.0' })
  const profile = await named('profile', async (name) => {
    const config = { user: { type: 'string', secret: false, value: 'u' } }
    return (await seedProfile(request, { name, type: 'custom', config })).id
  })
  const environment = await named('environment', async (name) => {
    const resp = await request.post(`${BACKEND_URL}/environments/`, { data: { name, description: '' } })
    expect(resp.ok(), `POST /environments: ${resp.status()}`).toBeTruthy()
    return String((await resp.json()).data.id)
  })
  const run = await named('run', async (name) => {
    const seeded = await seedFinishedRun(request, { entityType: 'suite', entityId: suite.id, name, startedHoursAgo: 2, endedHoursAgo: 1 })
    return seeded.id
  })
  s = { test: testOne, otherTest, suite, regression, fn, profile, environment, run }
})

test.afterAll(async ({ request }) => {
  if (!s) return
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  await request.delete(`${BACKEND_URL}/executions/${s.run.id}`).catch(() => undefined)
  await deleteEntities(request, { regressions: [s.regression.id], suites: [s.suite.id], tests: [s.test.id, s.otherTest.id] })
  await request.delete(`${BACKEND_URL}/functions/${s.fn.functionId}?cascade=true`).catch(() => undefined)
  await request.delete(`${BACKEND_URL}/profiles/${s.profile.id}`).catch(() => undefined)
  await request.delete(`${BACKEND_URL}/environments/${s.environment.id}`).catch(() => undefined)
})

/** The seeded row of one list, narrowed by a search. */
async function openList(page: Page, route: string, target: Named): Promise<void> {
  await page.goto(route === 'settings/environments' ? `/${route}` : `/${route}?search=${encodeURIComponent(target.name)}`)
  await expect(tableRows(page).first()).toBeVisible({ timeout: 15_000 })
  if (route === 'settings/environments') {
    await page.getByTestId('search-input').locator('input').fill(target.name)
    await expect(tableRows(page), 'the search leaves one row').toHaveCount(1)
  }
  await expect(rowOf(page, target.id), `the ${route} list shows the seeded row`).toBeVisible()
}

const menuItem = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true })

async function rowMenu(page: Page, id: string, item: string, trigger = 'row-actions-menu'): Promise<void> {
  await rowOf(page, id).getByTestId(trigger).click()
  await menuItem(page, item).click()
}

/** Press the button of the open question. */
async function confirm(page: Page, name: string): Promise<void> {
  await page.getByRole('alertdialog').getByRole('button', { name, exact: true }).click()
}

async function exportNow(page: Page): Promise<void> {
  await page.getByTestId('export-dialog').getByTestId('export-button').click()
}

interface FailedAction {
  list: string
  action: string
  route: string
  row: () => Named
  /** The request that fails. */
  fails: () => [path: string, method: string]
  act: (page: Page, id: string) => Promise<void>
  title: string
}

const fn = (): Named => ({ id: s.fn.functionId, name: s.fn.name })
const FUNCTION_MENU = 'action-menu-trigger'

/** Delete and Duplicate, of one row and of a selection, are the same on Suites and Regressions. */
const collections = (['suites', 'regressions'] as const).flatMap((route): FailedAction[] => {
  const list = route === 'suites' ? 'Suites' : 'Regressions'
  const row = () => (route === 'suites' ? s.suite : s.regression)
  return [
    {
      list, route, row,
      action: 'delete',
      fails: () => [`/${route}/${row().id}`, 'DELETE'],
      act: async (page, id) => {
        await rowMenu(page, id, 'Delete')
        await confirm(page, 'Delete')
      },
      title: 'Delete Failed',
    },
    {
      list, route, row,
      action: 'duplicate',
      fails: () => [`/${route}/${row().id}/clone`, 'POST'],
      act: (page, id) => rowMenu(page, id, 'Duplicate'),
      title: 'Duplicate Failed',
    },
    {
      list, route, row,
      action: 'mass delete',
      fails: () => [`/${route}/batch`, 'DELETE'],
      act: async (page, id) => {
        await selectRows(page, [id])
        await chooseMassAction(page, 'Delete')
        await confirmDeleteAll(page)
      },
      title: 'Delete Failed',
    },
    {
      list, route, row,
      action: 'mass duplicate',
      fails: () => [`/${route}/batch/clone`, 'POST'],
      act: async (page, id) => {
        await selectRows(page, [id])
        await chooseMassAction(page, 'Duplicate')
      },
      title: 'Duplicate Failed',
    },
  ]
})

const ACTIONS: FailedAction[] = [
  ...collections,
  {
    list: 'Functions',
    action: 'delete',
    route: 'functions',
    row: fn,
    fails: () => [`/functions/${s.fn.functionId}`, 'DELETE'],
    act: async (page, id) => {
      await rowMenu(page, id, 'Delete', FUNCTION_MENU)
      await confirm(page, 'Delete')
    },
    title: 'Delete Failed',
  },
  {
    list: 'Functions',
    action: 'mass delete',
    route: 'functions',
    row: fn,
    fails: () => ['/functions/batch', 'DELETE'],
    act: async (page, id) => {
      await selectRows(page, [id])
      await chooseMassAction(page, 'Delete')
      await confirmDeleteAll(page)
    },
    title: 'Delete Failed',
  },
  {
    list: 'Functions',
    action: 'export',
    route: 'functions',
    row: fn,
    fails: () => [`/functions/${s.fn.functionId}/export`, 'GET'],
    act: async (page, id) => {
      await rowMenu(page, id, 'Export', FUNCTION_MENU)
      await exportNow(page)
    },
    title: 'Export Failed',
  },
  {
    list: 'Tests',
    action: 'export',
    route: 'tests',
    row: () => s.test,
    fails: () => [`/tests/${s.test.id}/export`, 'GET'],
    act: async (page, id) => {
      await rowMenu(page, id, 'Export', FUNCTION_MENU)
      await exportNow(page)
    },
    title: 'Export Failed',
  },
  {
    list: 'Profiles',
    action: 'load for editing',
    route: 'profiles',
    row: () => s.profile,
    fails: () => [`/profiles/${s.profile.id}`, 'GET'],
    act: async (page, id) => rowOf(page, id).getByTestId('action-edit').click(),
    title: 'Profile Not Opened',
  },
  {
    list: 'Profiles',
    action: 'duplicate',
    route: 'profiles',
    row: () => s.profile,
    fails: () => [`/profiles/${s.profile.id}/duplicate`, 'POST'],
    act: (page, id) => rowMenu(page, id, 'Duplicate', FUNCTION_MENU),
    title: 'Duplicate Failed',
  },
  {
    list: 'Environments',
    action: 'duplicate',
    route: 'settings/environments',
    row: () => s.environment,
    fails: () => [`/environments/${s.environment.id}/duplicate`, 'POST'],
    act: (page, id) => rowMenu(page, id, 'Duplicate', FUNCTION_MENU),
    title: 'Duplicate Failed',
  },
  {
    list: 'Executions',
    action: 'delete',
    route: 'executions',
    row: () => s.run,
    fails: () => [`/executions/${s.run.id}`, 'DELETE'],
    act: async (page, id) => {
      await rowOf(page, id).getByTestId('row-action-delete').click()
      await confirm(page, 'Delete')
    },
    title: 'Delete Failed',
  },
  {
    list: 'Executions',
    action: 're-run load',
    route: 'executions',
    row: () => s.run,
    fails: () => [`/executions/${s.run.id}`, 'GET'],
    act: async (page, id) => rowOf(page, id).getByTestId('row-action-rerun').click(),
    title: 'Re-run Failed',
  },
]

/** One error toast with the title and the reason, and nothing else in place of the list or page. */
async function expectReason(page: Page, title: string): Promise<void> {
  const toast = toastWith(page, title)
  await expect(toast.getByText(title, { exact: true })).toBeVisible()
  await expect(toast.getByText(REASON, { exact: true })).toBeVisible()
  await expect(toast.locator('[data-toast-icon="error"]')).toHaveCount(1)
  await expect(openToasts(page)).toHaveCount(1)
  await expect(page.getByTestId('error-state')).toHaveCount(0)
  await expect(page.getByTestId('environments-error')).toHaveCount(0)
}

test.describe('V-ACTION-FAILURE: a failed action on a list', () => {
  for (const c of ACTIONS) {
    test(`${c.list}: a failed ${c.action} is a toast with its reason, and the list stays`, async ({ page }) => {
      await openList(page, c.route, c.row())
      const [path, method] = c.fails()
      await failApiRoute(page, apiPathMatcher(path), { detail: REASON }, method)
      await c.act(page, c.row().id)
      await expect(toastWith(page, c.title), `the toast is titled ${c.title}`).toHaveCount(1)
      await expectReason(page, c.title)
      await expect(rowOf(page, c.row().id), 'the row is still listed').toBeVisible()
    })
  }

  test('Executions: a failed stop is a toast with its reason, and the list stays', async ({ page, request }) => {
    const hold = await named('hold', (name) => seedHoldTest(request, name, 60_000))
    const run = await startTrackedRun(request, 'test', hold.id, await e2eEnvironmentId(request))
    await openList(page, 'executions', { id: run, name: hold.name })
    await failApiRoute(page, apiPathMatcher(`/executions/${run}/stop`), { detail: REASON }, 'PUT')
    await rowOf(page, run).getByTestId('row-action-stop').click()
    await confirm(page, 'Stop')
    await expect(toastWith(page, 'Stop Failed'), 'the toast is titled Stop Failed').toHaveCount(1)
    await expectReason(page, 'Stop Failed')
    await expect(rowOf(page, run)).toBeVisible()
    await stopRunsOf(request, [hold.id])
    await request.delete(`${BACKEND_URL}/executions/${run}`)
    await deleteEntities(request, { tests: [hold.id] })
  })

  test('Tests: a failed save before a switch is a toast with its reason, and the list and the edits stay', async ({ page }) => {
    await openTest(page, s.test.id)
    await dragNodeBy(page, 'quick-log', { confirmTestId: 'toolbar-save-button' })
    await page.getByTestId('sidebar').getByRole('link', { name: 'Tests', exact: true }).click()
    await page.getByTestId('search-input').locator('input').fill(s.otherTest.name)
    await rowOf(page, s.otherTest.id).getByTestId('test-name').click()
    const question = page.getByTestId('switch-test-dialog')
    await expect(question).toBeVisible()
    await failApiRoute(page, apiPathMatcher(`/tests/${s.test.id}`), { detail: REASON }, 'PUT')
    await question.getByRole('button', { name: /^Save/ }).click()
    await expect(toastWith(page, 'Save Failed'), 'the toast is titled Save Failed').toHaveCount(1)
    await expectReason(page, 'Save Failed')
    await expect(page.getByTestId('tests-page')).toBeVisible()
    await expect(rowOf(page, s.otherTest.id)).toBeVisible()
  })

  test('a delete that landed and a list that then cannot load is a page load failure, never Delete Failed', async ({ page, request }) => {
    const gone = await named('gone', (name) => seedSuite(request, name, []))
    await openList(page, 'suites', gone)
    let failing = false
    await failApiRoute(page, apiPathMatcher('/suites'), () => (failing ? { detail: REASON } : null))
    await rowOf(page, gone.id).getByTestId('row-actions-menu').click()
    await menuItem(page, 'Delete').click()
    failing = true
    await confirm(page, 'Delete')
    await expect(page.getByTestId('error-state-title')).toHaveText('Unable to load suites')
    await expect(openToasts(page)).toHaveCount(0)
    expect((await request.get(`${BACKEND_URL}/suites/${gone.id}`)).status(), 'the delete landed').toBe(404)
  })
})

test.describe('V-ACTION-FAILURE: a failed action on a page', () => {
  for (const on of [SUITE_PAGE, REGRESSION_PAGE]) {
    const row = () => (on.what === 'Suite' ? s.suite : s.regression)
    const member = () => (on.what === 'Suite' ? s.test : s.suite)

    test(`${on.what} page: a failed save of the list is a toast, and edit mode keeps the edits`, async ({ page, request }) => {
      await page.goto(`/${on.route}/${row().id}`)
      await editMembers(page, on)
      await excludeMember(page, on, member().id)
      const left = await tableRows(page).count()
      const before = await storedMembers(request, on, row().id)
      await failApiRoute(page, apiPathMatcher(`/${on.route}/${row().id}`), { detail: REASON }, 'PUT')
      await page.getByTestId(on.save).click()
      await expect(toastWith(page, 'Save Failed'), 'the toast is titled Save Failed').toHaveCount(1)
      await expectReason(page, 'Save Failed')
      await expect(page.getByText(REASON, { exact: true }), 'the reason stands nowhere else').toHaveCount(1)
      await expect(page.getByTestId(on.save), 'edit mode stays').toBeVisible()
      await expect(tableRows(page), 'with the edit').toHaveCount(left)
      expect(await storedMembers(request, on, row().id), 'nothing was saved').toEqual(before)
    })

    test(`${on.what} page: a failed delete or save of the details stays on the window it was made in`, async ({ page }) => {
      await page.goto(`/${on.route}/${row().id}`)
      await expect(page.getByTestId(on.page)).toBeVisible()
      await failApiRoute(page, apiPathMatcher(`/${on.route}/${row().id}`), { detail: REASON }, 'PUT')
      await failApiRoute(page, apiPathMatcher(`/${on.route}/${row().id}`), { detail: REASON }, 'DELETE')

      await page.getByTestId('edit-details-btn').click()
      const details = page.getByRole('dialog', { name: `Edit ${on.what} Details`, exact: true })
      await details.getByTestId('edit-details-description').fill('a new description')
      await details.getByRole('button', { name: 'Save', exact: true }).click()
      await expect(details.getByText(REASON)).toBeVisible()
      await expect(details.getByTestId('edit-details-description'), 'the edit stays').toHaveValue('a new description')
      await expect(openToasts(page)).toHaveCount(0)
      await page.reload()

      await page.getByTestId(on.what === 'Suite' ? 'suite-delete-btn' : 'delete-regression-btn').click()
      const question = page.getByTestId('delete-confirmation-dialog')
      await question.getByRole('button', { name: 'Delete', exact: true }).click()
      await expect(question.getByText(REASON)).toBeVisible()
      await expect(openToasts(page)).toHaveCount(0)
    })
  }

  test('Function page: a failed delete of a version and of the Function are toasts, and the page stays', async ({ page }) => {
    await page.goto(`/functions/${s.fn.functionId}`)
    await expect(page.getByTestId('version-nav-item-1.1.0')).toBeVisible()
    await failApiRoute(page, apiPathMatcher(`/functions/${s.fn.functionId}/versions/1.1.0`), { detail: REASON }, 'DELETE')
    await failApiRoute(page, apiPathMatcher(`/functions/${s.fn.functionId}`), { detail: REASON }, 'DELETE')

    await page.getByTestId('version-delete-1.1.0').click()
    await confirm(page, 'Delete')
    await expect(toastWith(page, 'Delete Failed'), 'the toast is titled Delete Failed').toHaveCount(1)
    await expectReason(page, 'Delete Failed')
    await expect(page.getByText(REASON, { exact: true }), 'the reason stands nowhere else').toHaveCount(1)
    await expect(page.getByTestId('version-nav-item-1.1.0')).toBeVisible()
    await openToasts(page).getByRole('button', { name: 'Dismiss notification', exact: true }).click()
    await expect(openToasts(page)).toHaveCount(0)

    await page.getByTestId('delete-function').click()
    await confirm(page, 'Delete')
    await expectReason(page, 'Delete Failed')
    await expect(page.getByTestId('function-detail-page')).toBeVisible()
  })
})
