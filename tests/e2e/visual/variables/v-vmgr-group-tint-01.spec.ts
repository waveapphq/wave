/** V-VMGR-GROUP-TINT-01: Variable Manager group headers draw their resting tint (REQ-3.1.3.11). */

import { test, expect, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../helpers/canvas'
import { BACKEND_URL } from '../../helpers/config'
import { expandVariableManager } from '../../helpers/variable-create'
import { digIn } from '../../helpers/workbench'
import { randomUUID } from 'node:crypto'
import fs from 'fs'
import path from 'path'

const FIXTURE_PATH = path.resolve(__dirname, '../../fixtures/canvas/v-vmgr-09/fixture.json')
const FN_NODE = 'e081b010-e87f-403f-b539-9ceb52e0ed24'

type Rgba = [number, number, number, number]

let testId: string

// A CSS color as the browser paints it, in 0 to 255 RGBA
async function paintedColor(page: Page, cssColor: string): Promise<Rgba> {
  return page.evaluate((color) => {
    const probe = document.createElement('span')
    probe.style.backgroundColor = color
    document.body.appendChild(probe)
    const computed = getComputedStyle(probe).backgroundColor
    probe.remove()
    const ctx = document.createElement('canvas').getContext('2d')!
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = computed
    ctx.fillRect(0, 0, 1, 1)
    return Array.from(ctx.getImageData(0, 0, 1, 1).data) as [number, number, number, number]
  }, cssColor)
}

// An element's computed color property, in 0 to 255 RGBA
async function propertyColor(target: Locator, prop: 'backgroundColor' | 'borderBottomColor'): Promise<Rgba> {
  return target.evaluate((el, name) => {
    const ctx = document.createElement('canvas').getContext('2d')!
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = getComputedStyle(el)[name]
    ctx.fillRect(0, 0, 1, 1)
    return Array.from(ctx.getImageData(0, 0, 1, 1).data) as [number, number, number, number]
  }, prop)
}

// The token color at 40 percent: alpha about 102 of 255, the token's own hue
function expectFortyPercentOf(actual: Rgba, token: Rgba, what: string): void {
  expect(Math.abs(actual[3] - 102), `${what}: alpha is 40 percent (got ${actual.join(', ')})`).toBeLessThanOrEqual(5)
  for (let i = 0; i < 3; i++) {
    expect(Math.abs(actual[i] - token[i]), `${what}: channel ${i} is the token's (got ${actual.join(', ')}, token ${token.join(', ')})`).toBeLessThanOrEqual(5)
  }
}

test.beforeAll(async ({ request }) => {
  const fixture = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf-8'))
  fixture.name = `V-VMGR-GROUP-TINT-01 ${Date.now()}-${randomUUID().slice(0, 6)}`
  const resp = await request.post(`${BACKEND_URL}/tests`, { data: fixture })
  const body = await resp.json().catch(() => null)
  expect(resp.ok(), `POST /tests failed: ${resp.status()} - ${JSON.stringify(body)}`).toBeTruthy()
  testId = (body.data?.id ?? body.id) as string
})

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
})

test.describe('V-VMGR-GROUP-TINT-01: group header tint', () => {
  test('V-VMGR-GROUP-TINT-01-S1: PARAMETERS and VARIABLES headers rest at 40 percent subtle background and border', async ({
    page,
  }) => {
    await page.request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    await page.goto(`/workbench?editTest=${testId}`)
    await page.evaluate(() => localStorage.clear())
    await page.goto(`/workbench?editTest=${testId}`)
    await waitForCanvasLoad(page)

    await digIn(page, FN_NODE)
    await expandVariableManager(page)
    const headers = [
      page.locator('[data-testid="var-group-parameters-trigger"]'),
      page.locator('[data-testid="var-group-variables-trigger"]'),
    ]
    await expect(headers[0], 'the drilled Function shows PARAMETERS').toHaveText(/PARAMETERS/)
    await expect(headers[1], 'the drilled Function shows VARIABLES').toHaveText(/VARIABLES/)
    await page.mouse.move(1, 1)

    const subtle = await paintedColor(page, 'var(--color-bg-subtle)')
    const border = await paintedColor(page, 'var(--color-border-default)')
    for (const [i, header] of headers.entries()) {
      const name = i === 0 ? 'PARAMETERS' : 'VARIABLES'
      expectFortyPercentOf(await propertyColor(header, 'backgroundColor'), subtle, `${name} background`)
      await expect(header).toHaveCSS('border-bottom-width', '1px')
      expectFortyPercentOf(await propertyColor(header, 'borderBottomColor'), border, `${name} bottom border`)
    }
  })
})
