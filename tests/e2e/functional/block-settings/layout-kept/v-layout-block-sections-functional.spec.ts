/** V-LAYOUT-BLOCK-SECTIONS: each Block's settings window keeps its open sections, branch cards, place and size in the tab (REQ-5.2.1.50, SHELL-9). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { groupHeader, secretsTrigger } from '../../../helpers/config-sheet'
import { closeBlockSheet } from '../../../helpers/entry-editors'
import { controlBlock, logBlock, pluginBlock } from '../../../helpers/fn-block'
import { createValidTest, openTest, startEdge } from '../../../helpers/fn-seed'
import { dragBy, leaveWorkbenchAndReturn, reloadWorkbench } from '../../../helpers/layout-kept'
import { deleteEntities, uniqueName } from '../../../helpers/tracked-run'
import { configSheet, openBlockSheet } from '../../../helpers/workbench'

const HTTP_A = 'layout-http-a'
const HTTP_B = 'layout-http-b'
const SWITCH_A = 'layout-switch-a'
const SWITCH_B = 'layout-switch-b'
const SECTIONS = ['Timeouts & Retries', 'Connection']

let testId = ''

test.use({ viewport: { width: 1440, height: 900 } })

const httpBlock = (id: string, label: string, y: number) =>
  pluginBlock(id, label, 'http-client', 'network', {
    values: { url: 'https://example.test/status', method: 'GET', verify_ssl: false },
    position: { x: 200, y },
  })

const caseOf = (id: string, label: string, value: string) => ({
  id,
  type: 'case',
  label,
  break: true,
  conditions: [
    {
      id: `${id}-row`,
      type: 'literal',
      variable: 'state',
      value_type: 'string',
      operator: 'equals',
      reference_value: value,
      reference_is_expression: false,
    },
  ],
})

const switchBlock = (id: string, label: string, y: number) =>
  controlBlock(id, label, 'switch-case', 'conditional', {
    values: { branches: [caseOf('branch_0', 'In stock', 'in'), caseOf('branch_1', 'Not found', 'none')] },
    position: { x: 500, y },
  })

const link = (source: string, target: string, sourceHandle?: string) => ({
  id: `e-${source}-${sourceHandle ?? 'out'}-${target}`,
  source,
  target,
  type: 'default',
  ...(sourceHandle ? { sourceHandle } : {}),
})

test.beforeAll(async ({ request }) => {
  testId = await createValidTest(request, {
    name: uniqueName('zz-layout-blocks'),
    nodes: [
      httpBlock(HTTP_A, 'Get stock', 120),
      httpBlock(HTTP_B, 'Get price', 240),
      switchBlock(SWITCH_A, 'Route on stock', 360),
      switchBlock(SWITCH_B, 'Route on price', 560),
      logBlock('layout-log-a', 'Log stock', "'stock'", { position: { x: 300, y: 480 } }),
      logBlock('layout-log-b', 'Log price', "'price'", { position: { x: 300, y: 680 } }),
    ],
    edges: [
      startEdge(HTTP_A),
      link(HTTP_A, HTTP_B),
      link(HTTP_B, SWITCH_A),
      link(SWITCH_A, 'layout-log-a', 'branch_0'),
      link(SWITCH_A, SWITCH_B, 'then'),
      link(SWITCH_B, 'layout-log-b', 'branch_0'),
    ],
    variables: { state: { type: 'string', value: 'in' } },
  })
})

test.afterAll(async ({ request }) => {
  await deleteEntities(request, { tests: [testId] })
})

/** The open state of the window's two parameter sections and Secrets. */
async function expectSections(sheet: Locator, open: boolean, what: string): Promise<void> {
  const wanted = String(open)
  for (const name of SECTIONS) {
    await expect(groupHeader(sheet, name), `${what}: ${name}`).toHaveAttribute('aria-expanded', wanted)
  }
  await expect(secretsTrigger(sheet), `${what}: Secrets`).toHaveAttribute('aria-expanded', wanted)
}

const card = (sheet: Locator, branch: string): Locator => sheet.getByTestId(`case-toggle-${branch}`)

/** The two case cards of a Switch, as each stands. */
async function expectCards(sheet: Locator, first: 'open' | 'closed', second: 'open' | 'closed', what: string): Promise<void> {
  await expect(card(sheet, 'branch_0'), `${what}: the first case`).toHaveAttribute('aria-expanded', String(first === 'open'))
  await expect(card(sheet, 'branch_1'), `${what}: the second case`).toHaveAttribute('aria-expanded', String(second === 'open'))
}

interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** The window's place and size, once it stands still. */
async function boxOf(page: Page): Promise<Box> {
  const read = async () => JSON.stringify(await configSheet(page).boundingBox())
  let last = ''
  await expect
    .poll(async () => {
      const now = await read()
      const still = now === last && now !== 'null'
      last = now
      return still
    }, { message: 'the Block window stands still' })
    .toBe(true)
  const box = JSON.parse(last) as Box
  return { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) }
}

function expectSameBox(actual: Box, wanted: Box, what: string): void {
  for (const side of ['x', 'y', 'width', 'height'] as const) {
    expect(Math.abs(actual[side] - wanted[side]), `${what}: ${side} ${actual[side]} is ${wanted[side]}`).toBeLessThanOrEqual(1)
  }
}

test.describe('V-LAYOUT-BLOCK-SECTIONS: a Block window comes back as it was left', () => {
  test('opened sections and Secrets come back for their Block, after a leave and a reload too; another HTTP Client keeps its own', async ({
    page,
  }) => {
    await openTest(page, testId)
    let sheet = await openBlockSheet(page, HTTP_A)
    await expectSections(sheet, false, 'the first opening')
    for (const name of SECTIONS) await groupHeader(sheet, name).click()
    await secretsTrigger(sheet).click()
    await expectSections(sheet, true, 'opened by hand')
    await closeBlockSheet(sheet)

    sheet = await openBlockSheet(page, HTTP_A)
    await expectSections(sheet, true, 'opened again')
    await closeBlockSheet(sheet)

    sheet = await openBlockSheet(page, HTTP_B)
    await expectSections(sheet, false, 'the other HTTP Client')
    await closeBlockSheet(sheet)

    await leaveWorkbenchAndReturn(page)
    sheet = await openBlockSheet(page, HTTP_A)
    await expectSections(sheet, true, 'after leaving')
    await closeBlockSheet(sheet)

    await reloadWorkbench(page)
    sheet = await openBlockSheet(page, HTTP_A)
    await expectSections(sheet, true, 'after a reload')
    await groupHeader(sheet, SECTIONS[0]).click()
    await closeBlockSheet(sheet)
    sheet = await openBlockSheet(page, HTTP_A)
    await expect(groupHeader(sheet, SECTIONS[0]), 'a section closed again stays closed').toHaveAttribute('aria-expanded', 'false')
    await expect(groupHeader(sheet, SECTIONS[1]), 'the other one stays open').toHaveAttribute('aria-expanded', 'true')
  })

  test('a closed case card comes back closed for its Switch and its case; another Switch keeps its own', async ({ page }) => {
    await openTest(page, testId)
    let sheet = await openBlockSheet(page, SWITCH_A)
    await expectCards(sheet, 'open', 'open', 'the first opening')
    await card(sheet, 'branch_0').click()
    await closeBlockSheet(sheet)

    sheet = await openBlockSheet(page, SWITCH_A)
    await expectCards(sheet, 'closed', 'open', 'opened again')
    await closeBlockSheet(sheet)

    sheet = await openBlockSheet(page, SWITCH_B)
    await expectCards(sheet, 'open', 'open', 'the other Switch')
    await closeBlockSheet(sheet)

    await reloadWorkbench(page)
    sheet = await openBlockSheet(page, SWITCH_A)
    await expectCards(sheet, 'closed', 'open', 'after a reload')
  })

  test('a moved and resized window opens at that place and size after a reload, in view in a smaller browser window, and never by itself', async ({
    page,
  }) => {
    await openTest(page, testId)
    const sheet = await openBlockSheet(page, HTTP_A)
    const first = await boxOf(page)
    await dragBy(page, page.getByTestId('element-config-sheet-drag-handle'), -180, 60)
    await dragBy(page, sheet.getByTestId('dialog-resize-corner'), 120, -120)
    const kept = await boxOf(page)
    expect(kept, 'the window was moved and resized').not.toEqual(first)

    await reloadWorkbench(page)
    await expect(configSheet(page), 'an open window is not opened again by a reload').toHaveCount(0)
    await openBlockSheet(page, HTTP_A)
    expectSameBox(await boxOf(page), kept, 'after a reload')
    await closeBlockSheet(configSheet(page))

    await openBlockSheet(page, HTTP_B)
    expectSameBox(await boxOf(page), first, 'the other HTTP Client opens at the default place')
    await closeBlockSheet(configSheet(page))

    await page.setViewportSize({ width: 800, height: 600 })
    await openBlockSheet(page, HTTP_A)
    const small = await boxOf(page)
    expect(small.x, 'the left edge is in view').toBeGreaterThanOrEqual(0)
    expect(small.y, 'the top edge is in view').toBeGreaterThanOrEqual(0)
    expect(small.x + small.width, 'the right edge is in view').toBeLessThanOrEqual(801)
  })
})
