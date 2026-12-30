/** V-ICON-BUTTON-SIZES-01: every icon button is drawn at the size it asks for, with no side padding (REQ-5.2.1.6). */

import { randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { apiPathMatcher, failApiRoute } from '../../helpers/api-route'
import { expandPalette } from '../../helpers/canvas'
import { openCipherPicker } from '../../helpers/choice-tls'
import { BACKEND_URL, ensureEnvironment } from '../../helpers/config'
import { expandGroup, openPartsEditor } from '../../helpers/entry-editors'
import { openSystemVariablesOnNewRow } from '../../helpers/entity-variables'
import { exec } from '../../helpers/exec'
import { chainEdges, csvBlock, logBlock, pluginBlock, type Rec } from '../../helpers/fn-block'
import { createValidTest, openTest, publishLibraryFunction, validateTest } from '../../helpers/fn-seed'
import { discardBlockSheet } from '../../helpers/number-entry'
import { openStringParamSheet } from '../../helpers/param-config'
import { openProfileEditor, seedProfile } from '../../helpers/profiles'
import { QUICK_ADD_POPOVER } from '../../helpers/quick-add'
import { uploadTestData } from '../../helpers/testdata'
import { deleteEntities, seedQuickTest, seedRegression, seedSuite } from '../../helpers/tracked-run'
import { openBlockSheet, selectEnvironment } from '../../helpers/workbench'
import { noteNode } from '../../functional/control-blocks/note-control/note-flows'
import {
  clickContinue,
  expectPausedAt,
  setDebugOption,
  startDebugRun,
  waitForStatus,
} from '../../functional/runs/debug-step/helpers'
import {
  IF_BRANCH,
  IF_ELSE_ID,
  IF_ELSE_LABEL,
  RETRIES_GROUP,
  SETTER_ID,
  SETTER_LABEL,
  SLOW_BRANCH,
  deleteControlTest,
  openControlWindow,
  seedControlTest,
} from '../control-blocks/control-fields-seed'

const STAMP = randomUUID().slice(0, 8)
const NAMES = {
  test: `zz-icons ${STAMP} test`,
  blocks: `zz-icons ${STAMP} blocks`,
  suite: `zz-icons ${STAMP} suite`,
  regression: `zz-icons ${STAMP} regression`,
  profile: `zz-icons ${STAMP} profile`,
  fn: `zz-icons ${STAMP}`,
}
const DATA_FILE = 'orders.csv'
const FAILED_FILE = 'notes.txt'

const IDS = {
  first: 'icons-first-log',
  json: 'icons-json',
  jsonFromVariable: 'icons-json-variable',
  csv: 'icons-csv',
  http: 'icons-http',
  scriptFile: 'icons-script-file',
  script: 'icons-script',
  note: 'icons-note',
} as const

/** A square icon button of `size` px whose sides leave the icon all its room. */
const square = (size: 24 | 28 | 32 | 36): string => `${size} x ${size}, side padding 0px 0px`

/** The drawn size of each button, free of the canvas zoom and of a hover effect. */
async function drawn(buttons: Record<string, Locator>): Promise<Record<string, string>> {
  const sizes: Record<string, string> = {}
  for (const [name, button] of Object.entries(buttons)) {
    await expect(button, `${name} is shown`).toBeVisible()
    sizes[name] = await button.evaluate((el) => {
      const { offsetWidth, offsetHeight } = el as HTMLElement
      const { paddingLeft, paddingRight } = getComputedStyle(el)
      return `${offsetWidth} x ${offsetHeight}, side padding ${paddingLeft} ${paddingRight}`
    })
  }
  return sizes
}

const named = (scope: Page | Locator, name: string): Locator => scope.getByRole('button', { name, exact: true })

const position = (column: number, row: number): { x: number; y: number } => ({ x: 100 + column * 260, y: 120 + row * 140 })

/** The Blocks whose windows hold icon buttons, and a Note. */
function blocks(): Rec[] {
  const sort = (id: string, column: string): Rec => ({ id, column: { mode: 'name', value: column }, direction: 'asc' })
  return [
    logBlock(IDS.first, 'Say hello', "'hello'", { position: position(1, 0) }),
    pluginBlock(IDS.json, 'Read the order', 'json-parser', 'data', {
      position: position(0, 1),
      values: { json_content: '{"order": {"id": 1042}}', queries: { order_id: '$.order.id' }, output_mode: 'combined' },
    }),
    pluginBlock(IDS.jsonFromVariable, 'Read a variable', 'json-parser', 'data', {
      position: position(1, 1),
      values: { json_content: 'order_json', queries: { order_id: '$.order.id' }, output_mode: 'combined' },
      expressionFields: ['json_content'],
    }),
    csvBlock(IDS.csv, 'Read the table', {
      position: position(2, 1),
      values: {
        csv_content: 'id,amount\na,3\nb,8',
        sorts: [sort('by-amount', 'amount'), sort('by-id', 'id')],
        filters: [
          {
            id: 'only-a',
            column: { mode: 'name', value: 'id' },
            asType: 'string',
            conditions: [
              {
                id: 'is-a',
                type: 'literal',
                variable: '_cell',
                value_type: 'string',
                operator: 'equals',
                reference_value: 'a',
                reference_is_expression: false,
              },
            ],
          },
        ],
      },
    }),
    pluginBlock(IDS.http, 'Send the file', 'http-client', 'network', {
      position: position(0, 2),
      values: {
        url: 'http://service.example.test/upload',
        method: 'POST',
        body_mode: 'multipart',
        response_mode: 'body',
        parts: [
          { kind: 'text', name: 'title', value: 'report' },
          { kind: 'text', name: 'owner', value: 'qa-team' },
        ],
      },
    }),
    pluginBlock(IDS.scriptFile, 'Run a script file', 'python', 'system', {
      position: position(1, 2),
      values: { script_type: 'file', script_file: 'testdata://report.py' },
    }),
    pluginBlock(IDS.script, 'Run a script', 'python', 'system', {
      position: position(2, 2),
      values: { script_type: 'source', script: "print('ok')" },
    }),
  ]
}

let seeded: { testId: string; blocksId: string; suiteId: string; regressionId: string; functionId: string; profileId: string }

async function seedBlocksTest(request: APIRequestContext): Promise<string> {
  const nodes = blocks()
  const testId = await createValidTest(request, {
    name: NAMES.blocks,
    nodes: [...nodes, noteNode(IDS.note, 'Look at this first', position(2, 0)) as unknown as Rec],
    edges: chainEdges(nodes.map((node) => String(node.id))),
    variables: { order_json: { value: '{"order": {"id": 7}}', type: 'string', scope: 'test' } },
  })
  expect((await validateTest(request, testId)).errors, 'the seeded Blocks validate with zero errors').toEqual([])
  return testId
}

test.describe.configure({ timeout: 90_000 })

test.beforeAll(async ({ request }) => {
  // Clears the store, then seeds five Environments and the Database Config Profile with a value in each.
  exec('./tests/e2e/fixtures/profiles/v-prof-03/01-seed.sh')
  await ensureEnvironment(request)
  const testId = await seedQuickTest(request, NAMES.test)
  const blocksId = await seedBlocksTest(request)
  await uploadTestData(request, blocksId, '', DATA_FILE, 'id,amount\na,3\n')
  const suiteId = await seedSuite(request, NAMES.suite, [testId])
  const regressionId = await seedRegression(request, NAMES.regression, [suiteId])
  const functionId = (await publishLibraryFunction(request, { name: NAMES.fn })).functionId
  const profileId = (await seedProfile(request, { name: NAMES.profile, type: 'http', config: { base_url: 'http://service.example.test' } })).id
  seeded = { testId, blocksId, suiteId, regressionId, functionId, profileId }

  const stored = await (await request.get(`${BACKEND_URL}/tests/${blocksId}`)).json()
  expect(
    (stored.data.workflow.nodes as Array<{ id: string }>).map((node) => node.id).sort(),
    'the seeded Blocks and the Note read back',
  ).toEqual(Object.values(IDS).sort())
})

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  await deleteEntities(request, {
    regressions: [seeded.regressionId],
    suites: [seeded.suiteId],
    tests: [seeded.testId, seeded.blocksId],
  })
  await request.delete(`${BACKEND_URL}/profiles/${seeded.profileId}`)
  const gone = await request.delete(`${BACKEND_URL}/functions/${seeded.functionId}?cascade=true`)
  expect(gone.ok(), 'the seeded Function is deleted').toBeTruthy()
})

test.describe('V-ICON-BUTTON-SIZES-01: icon buttons at their own size', () => {
  test('the left menu, open and closed', async ({ page }) => {
    await page.goto('/dashboard')
    const menu = page.locator('[data-sidebar="sidebar"]')
    const sizes = await drawn({ 'Collapse sidebar': named(menu, 'Collapse sidebar') })
    await named(menu, 'Collapse sidebar').click()
    Object.assign(
      sizes,
      await drawn({ 'Expand sidebar': named(menu, 'Expand sidebar'), 'Switch theme': menu.getByRole('button', { name: /^Switch to/ }) }),
    )

    expect(sizes).toEqual({
      'Collapse sidebar': square(32),
      'Expand sidebar': square(32),
      'Switch theme': square(32),
    })
  })

  test('the menu button of the top bar in a phone wide window', async ({ page }) => {
    await page.setViewportSize({ width: 600, height: 800 })
    await page.goto('/dashboard')

    expect(await drawn({ 'Toggle Sidebar': page.locator('[data-sidebar="trigger"]') })).toEqual({ 'Toggle Sidebar': square(28) })
  })

  test('the row buttons of the Tests, Suites, Regressions and Functions lists', async ({ page }) => {
    const sizes: Record<string, string> = {}
    for (const [list, name, button] of [
      ['tests', NAMES.test, 'action-run'],
      ['suites', NAMES.suite, 'row-action-run'],
      ['regressions', NAMES.regression, 'row-action-run'],
      ['functions', NAMES.fn, 'action-view'],
    ] as const) {
      await page.goto(`/${list}?search=${encodeURIComponent(name)}`)
      const row = page.locator('tbody tr').filter({ hasText: name }).first()
      Object.assign(sizes, await drawn({ [list]: row.getByTestId(button) }))
    }

    expect(sizes).toEqual({
      tests: square(32),
      suites: square(32),
      regressions: square(32),
      functions: square(32),
    })
  })

  test('the Suite page and the Regression page, view and edit mode', async ({ page }) => {
    const sizes: Record<string, string> = {}
    for (const [what, path, edit, pencil, exclude] of [
      ['Suite', `/suites/${seeded.suiteId}`, 'edit-tests-btn', 'test-edit-btn', 'test-exclude-btn'],
      ['Regression', `/regressions/${seeded.regressionId}`, 'edit-suites-btn', 'suite-edit-btn', 'suite-exclude-btn'],
    ] as const) {
      await page.goto(path)
      Object.assign(
        sizes,
        await drawn({
          [`${what}: Back`]: page.getByTestId('detail-back-btn'),
          [`${what}: Details pencil`]: page.getByTestId('edit-details-btn'),
          [`${what}: Variables pencil`]: page.getByTestId('edit-variables-btn'),
          [`${what}: row pencil`]: page.getByTestId(pencil),
        }),
      )
      await page.getByTestId(edit).click()
      Object.assign(sizes, await drawn({ [`${what}: row exclude`]: page.getByTestId(exclude) }))
    }

    expect(sizes).toEqual({
      'Suite: Back': square(32),
      'Suite: Details pencil': square(28),
      'Suite: Variables pencil': square(28),
      'Suite: row pencil': square(28),
      'Suite: row exclude': square(28),
      'Regression: Back': square(32),
      'Regression: Details pencil': square(28),
      'Regression: Variables pencil': square(28),
      'Regression: row pencil': square(28),
      'Regression: row exclude': square(28),
    })
  })

  test('Settings: Environments, SSH Hosts and the Variables window', async ({ page }) => {
    await page.goto('/settings/environments')
    const row = page.getByTestId('environment-row-actions').first()
    const sizes = await drawn({
      'Environment Edit': row.getByTestId('action-edit'),
      'Environment actions': row.getByTestId('action-menu-trigger'),
    })
    await page.goto('/settings/network/ssh-hosts')
    Object.assign(sizes, await drawn({ 'Host Remove': page.getByRole('button', { name: /^Remove / }).first() }))
    const dialog = await openSystemVariablesOnNewRow(page)
    Object.assign(sizes, await drawn({ 'Variable Delete': dialog.getByTestId('variable-delete-btn').first() }))

    expect(sizes).toEqual({
      'Environment Edit': square(32),
      'Environment actions': square(32),
      'Host Remove': square(32),
      'Variable Delete': square(32),
    })
  })

  test('Close of the Profile and the Copy Values windows', async ({ page }) => {
    const form = await openProfileEditor(page, 'Database Config', 'Staging')
    const sizes = await drawn({ 'Profile Close': form.getByTestId('modal-close') })
    await form.getByRole('button', { name: /Copy Values/i }).click()
    const copy = page.getByRole('dialog').filter({ hasText: 'Copy Values From' })
    Object.assign(sizes, await drawn({ 'Copy Values Close': named(copy, 'Close') }))

    expect(sizes).toEqual({ 'Profile Close': square(28), 'Copy Values Close': square(28) })
  })

  test('the Workbench: action bar, breadcrumb, shortcuts, palette and console', async ({ page }) => {
    await openTest(page, seeded.blocksId)
    const sizes = await drawn({
      Undo: page.getByTestId('toolbar-undo-button'),
      Redo: page.getByTestId('toolbar-redo-button'),
      'Debug Options': page.getByTestId('debug-options-gear'),
      Back: page.getByTestId('breadcrumb-back-arrow'),
      Shortcuts: page.getByTestId('hint-popover-toggle'),
    })
    const console = page.getByTestId('console-panel-header')
    await named(console, 'Toggle console').click()
    Object.assign(
      sizes,
      await drawn({
        'Toggle console': named(console, 'Toggle console'),
        'Copy logs': named(console, 'Copy logs'),
        'Download logs': named(console, 'Download logs'),
        'Console settings': named(console, 'Console settings'),
        'Clear console': named(console, 'Clear console'),
      }),
    )
    await named(console, 'Console settings').click()
    Object.assign(
      sizes,
      await drawn({
        'Decrease text size': named(page, 'Decrease text size'),
        'Increase text size': named(page, 'Increase text size'),
      }),
    )
    await page.keyboard.press('Escape')
    await expandPalette(page)
    Object.assign(sizes, await drawn({ 'Collapse palette': page.getByTestId('palette-collapse-button') }))

    expect(sizes).toEqual({
      Undo: square(32),
      Redo: square(32),
      'Debug Options': square(32),
      Back: square(28),
      Shortcuts: square(28),
      'Toggle console': square(24),
      'Copy logs': square(24),
      'Download logs': square(24),
      'Console settings': square(24),
      'Clear console': square(24),
      'Decrease text size': square(24),
      'Increase text size': square(24),
      'Collapse palette': square(28),
    })
  })

  test('a Note being edited', async ({ page }) => {
    await openTest(page, seeded.blocksId)
    const note = page.locator('[data-testid^="note-node-"]').first()
    await note.getByTestId('note-text-display').dblclick()
    await expect(note.getByTestId('note-text-editor')).toBeVisible()

    expect(
      await drawn({
        'Change note color': note.getByTestId('note-color-picker'),
        Accept: note.getByTestId('note-edit-accept'),
        Cancel: note.getByTestId('note-edit-cancel'),
      }),
    ).toEqual({ 'Change note color': square(24), Accept: square(24), Cancel: square(24) })
  })

  test('the Functions Library, Quick Insert, a variable window, Test Data and Session Artifacts', async ({ page }) => {
    await failApiRoute(page, apiPathMatcher(`/tests/${seeded.blocksId}/testdata/upload`), { detail: 'The disk is full' }, 'POST')
    await openTest(page, seeded.blocksId)

    await page.locator('[data-testid="workflow-canvas"]').click({ position: { x: 40, y: 40 } })
    await page.keyboard.press('Control+Space')
    const quickInsert = page.locator(QUICK_ADD_POPOVER)
    const sizes = await drawn({ 'Quick Insert Close': named(quickInsert, 'Close') })
    await named(quickInsert, 'Close').click()
    await expect(quickInsert).toBeHidden()

    const variables = page.getByTestId('variable-manager')
    if ((await variables.getAttribute('data-state')) === 'collapsed') await named(variables, 'Expand Variable Manager').click()
    await expect(variables).toHaveAttribute('data-state', 'expanded')
    const variableRow = page.locator('[aria-label="Variable order_json"]')
    await variableRow.hover()
    await variableRow.locator('[data-testid^="expand-button-"]').click()
    const closeVariable = named(page, 'Close inspector for order_json')
    Object.assign(sizes, await drawn({ 'Variable Close': closeVariable }))
    await closeVariable.click()
    await expect(closeVariable).toBeHidden()

    await page.getByTestId('breadcrumb-testdata-chip').click()
    const testData = page.getByTestId('testdata-sheet')
    await expect(named(testData, `Download ${DATA_FILE}`)).toBeVisible()
    await testData
      .locator('input[type="file"]')
      .first()
      .setInputFiles({ name: FAILED_FILE, mimeType: 'text/plain', buffer: Buffer.from('x') })
    Object.assign(
      sizes,
      await drawn({
        'Failed upload Dismiss': named(testData, `Dismiss ${FAILED_FILE}`),
        'Test Data Refresh': named(testData, 'Refresh'),
        'Test Data Close': named(testData, 'Close'),
      }),
    )
    await named(testData, 'Close').click()
    await expect(testData).toBeHidden()

    await page.getByTestId('breadcrumb-artifacts-chip').click()
    const artifacts = page.getByTestId('session-artifacts-sheet')
    Object.assign(
      sizes,
      await drawn({ 'Artifacts Refresh': named(artifacts, 'Refresh artifacts'), 'Artifacts Close': named(artifacts, 'Close') }),
    )
    await named(artifacts, 'Close').click()
    await expect(artifacts).toBeHidden()

    await expandPalette(page)
    await page.getByTestId('palette-blocks-library-button').click()
    const library = page.getByTestId('functions-library')
    Object.assign(
      sizes,
      await drawn({
        'Library Refresh': library.getByTestId('functions-library-refresh-button'),
        'Library Close': named(library, 'Close'),
      }),
    )

    expect(sizes).toEqual({
      'Quick Insert Close': square(28),
      'Variable Close': square(28),
      'Failed upload Dismiss': square(24),
      'Test Data Refresh': square(28),
      'Test Data Close': square(28),
      'Artifacts Refresh': square(28),
      'Artifacts Close': square(28),
      'Library Refresh': square(28),
      'Library Close': square(28),
    })
  })

  test('the window of a parser: its queries, its sorts and its filters', async ({ page }) => {
    await openTest(page, seeded.blocksId)
    const json = await openBlockSheet(page, IDS.json)
    const sizes = await drawn({
      'Window Close': named(json, 'Close'),
      'Test query': json.getByTestId('json-query-test-0'),
      'Delete query': json.getByTestId('json-query-delete-0'),
    })
    await discardBlockSheet(page, json)

    const fromVariable = await openBlockSheet(page, IDS.jsonFromVariable)
    await expect(fromVariable.getByTestId('json-query-test-0'), 'a query over a variable cannot be tested').toBeDisabled()
    Object.assign(sizes, await drawn({ 'Test query, not available': fromVariable.getByTestId('json-query-test-0') }))
    await discardBlockSheet(page, fromVariable)

    const csv = await openBlockSheet(page, IDS.csv)
    for (const section of ['csv-sorts-section-trigger', 'csv-filters-section-trigger']) {
      const trigger = csv.getByTestId(section)
      if ((await trigger.getAttribute('data-state')) !== 'open') await trigger.click()
      await expect(trigger).toHaveAttribute('data-state', 'open')
    }
    Object.assign(
      sizes,
      await drawn({
        'Move sort up': csv.getByTestId('sort-move-up-by-id'),
        'Move sort down': csv.getByTestId('sort-move-down-by-amount'),
        'Delete sort': csv.getByTestId('sort-delete-by-amount'),
        'Delete filter': csv.getByTestId('filter-delete-block-only-a'),
        'Delete filter condition': csv.getByTestId('filter-condition-delete-is-a'),
      }),
    )

    expect(sizes).toEqual({
      'Window Close': square(28),
      'Test query': square(32),
      'Delete query': square(32),
      'Test query, not available': square(32),
      'Move sort up': square(32),
      'Move sort down': square(32),
      'Delete sort': square(32),
      'Delete filter': square(32),
      'Delete filter condition': square(32),
    })
  })

  test('the windows of an If/Else and a Variable Setter', async ({ page, request }) => {
    const sizes: Record<string, string> = {}
    const conditionsId = await seedControlTest(request, 'condrow', 'dark')
    const setterId = await seedControlTest(request, 'setter', 'dark')
    try {
      await openTest(page, conditionsId)
      const conditions = await openControlWindow(page, IF_ELSE_ID, IF_ELSE_LABEL)
      const row = conditions.getByTestId(`branch-body-${IF_BRANCH}`)
      const group = conditions.getByTestId(`branch-body-${SLOW_BRANCH}`).getByTestId(`assert-group-${RETRIES_GROUP}`)
      Object.assign(
        sizes,
        await drawn({
          'Delete assertion': row.getByTestId('assert-delete-0'),
          'Move assertion up': row.getByTestId('assert-move-up-0'),
          'Move assertion down': row.getByTestId('assert-move-down-0'),
          'Add nested group': group.getByTestId(`assert-group-add-group-${RETRIES_GROUP}`),
          'Delete group': group.getByTestId(`assert-group-delete-${RETRIES_GROUP}`),
          'Move group up': group.getByTestId(`assert-group-move-up-${RETRIES_GROUP}`),
          'Move group down': group.getByTestId(`assert-group-move-down-${RETRIES_GROUP}`),
        }),
      )
      await openTest(page, setterId)
      const setter = await openControlWindow(page, SETTER_ID, SETTER_LABEL)
      Object.assign(sizes, await drawn({ 'Delete variable': setter.getByTestId('varset-delete-0') }))
    } finally {
      await deleteControlTest(request, conditionsId)
      await deleteControlTest(request, setterId)
    }

    expect(sizes).toEqual({
      'Delete assertion': square(32),
      'Move assertion up': square(32),
      'Move assertion down': square(32),
      'Add nested group': square(32),
      'Delete group': square(32),
      'Move group up': square(32),
      'Move group down': square(32),
      'Delete variable': square(32),
    })
  })

  test('the Parts editor, the cipher picker and the Profile binding window', async ({ page }) => {
    await openTest(page, seeded.blocksId)
    const http = await openBlockSheet(page, IDS.http)
    await expandGroup(http, 'Body')
    const parts = await openPartsEditor(page, http)
    const sizes = await drawn({ 'Parts Close': named(parts, 'Close parts editor') })
    await named(parts, 'Close parts editor').click()
    await expect(parts).toBeHidden()

    await expandGroup(http, 'TLS / Certificates')
    const ciphers = await openCipherPicker(page, http)
    Object.assign(sizes, await drawn({ 'Ciphers Close': named(ciphers, 'Close cipher picker') }))
    await named(ciphers, 'Close cipher picker').click()
    await expect(ciphers).toBeHidden()

    await named(http, 'Profiles').click()
    const binding = page.getByTestId('profile-binding-sheet')
    Object.assign(
      sizes,
      await drawn({ 'Profiles Close': named(binding, 'Close'), 'Add Profile': named(binding, `Add ${NAMES.profile}`) }),
    )
    await named(binding, `Add ${NAMES.profile}`).click()
    Object.assign(sizes, await drawn({ 'Remove Profile': named(binding, `Remove ${NAMES.profile}`) }))

    expect(sizes).toEqual({
      'Parts Close': square(28),
      'Ciphers Close': square(28),
      'Profiles Close': square(28),
      'Add Profile': square(24),
      'Remove Profile': square(32),
    })
  })

  test('the file picker and the script editor', async ({ page }) => {
    await openTest(page, seeded.blocksId)
    const fromFile = await openBlockSheet(page, IDS.scriptFile)
    await fromFile.getByTestId('param-browse-script_file').click()
    const picker = page.getByTestId('file-reference-picker-sheet')
    const sizes = await drawn({ 'File picker Close': named(picker, 'Close') })
    await named(picker, 'Close').click()
    await expect(picker).toBeHidden()
    await discardBlockSheet(page, fromFile)

    const editor = await openStringParamSheet(await openBlockSheet(page, IDS.script), page, 'script')
    Object.assign(sizes, await drawn({ Maximize: named(editor, 'Maximize'), 'Editor Close': named(editor, 'Close value editor') }))

    expect(sizes).toEqual({
      'File picker Close': square(28),
      Maximize: square(28),
      'Editor Close': square(28),
    })
  })

  test('the toolbar of a paused Debug run in a narrow window', async ({ page }) => {
    await openTest(page, seeded.testId)
    await selectEnvironment(page)
    await setDebugOption(page, 'first', true)
    await startDebugRun(page)
    await expectPausedAt(page, 'quick-log', 30_000)
    const labels = {
      'Step Over': 'action-step-over-button',
      'Step Into': 'action-step-into-button',
      'Repeat Step': 'action-repeat-step-button',
      Continue: 'action-continue-button',
      'Skip Block': 'action-skip-block-button',
      Stop: 'action-stop-button',
      'Focus Current': 'action-focus-current-button',
    }
    const buttons = Object.fromEntries(Object.entries(labels).map(([label, id]) => [label, page.getByTestId(id)]))
    for (const [label, button] of Object.entries(buttons)) {
      await expect(button, `${label} is its icon alone at this width`).toHaveText('')
    }
    const sizes = await drawn(buttons)
    await clickContinue(page)
    await waitForStatus(page, 'passed', 30_000)

    expect(sizes).toEqual(Object.fromEntries(Object.keys(labels).map((label) => [label, square(32)])))
  })

  test('the other buttons keep their sizes: a 36 and a 32 px icon button, a small and a medium one', async ({ page }) => {
    await page.goto('/suites')
    const sizes = await drawn({ 'New Suite': page.getByRole('button', { name: /New Suite/ }) })
    await page.goto(`/suites/${seeded.suiteId}`)
    Object.assign(sizes, await drawn({ 'Edit the Tests list': page.getByTestId('edit-tests-btn') }))
    await openTest(page, seeded.blocksId)
    await page.getByTestId('breadcrumb-testdata-chip').click()
    const testData = page.getByTestId('testdata-sheet')
    Object.assign(sizes, await drawn({ 'Download a file': named(testData, `Download ${DATA_FILE}`) }))
    await named(testData, 'Close').click()
    await expect(testData).toBeHidden()
    const http = await openBlockSheet(page, IDS.http)
    await expandGroup(http, 'Body')
    const parts = await openPartsEditor(page, http)
    Object.assign(sizes, await drawn({ 'Remove a part': parts.getByTestId('part-remove-0') }))

    expect(sizes).toEqual({
      'New Suite': expect.stringMatching(/^\d+ x 40, side padding 16px 16px$/),
      'Edit the Tests list': expect.stringMatching(/^\d+ x 32, side padding 12px 12px$/),
      'Download a file': square(36),
      'Remove a part': square(32),
    })
  })
})
