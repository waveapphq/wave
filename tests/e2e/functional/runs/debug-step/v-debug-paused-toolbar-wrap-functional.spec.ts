/** V-DEBUG-PAUSED-TOOLBAR-WRAP: the paused toolbar stays one row, icon-only when its labels do not fit (REQ-3.2.1.3, CANVAS-80). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { delayNode, logNode, startEdge } from '../../../helpers/fn-seed'
import { drawInPictureFont } from '../../../helpers/picture-font'
import { runtimeOptionsButton } from '../../../helpers/runtime-options'
import { selectEnvironment } from '../../../helpers/workbench'
import { waitForTooltipText } from '../../../helpers/tooltip-wait'
import {
  clickContinue,
  expectPausedAt,
  importAndNavigate,
  setDebugOption,
  startDebugRun,
  waitForStatus,
} from './helpers'

const FIRST = 'wrap-log-1'
const HOLD = 'wrap-hold'
const SECOND = 'wrap-log-2'
const ROW_HEIGHT = 48

/** The seven paused buttons, in toolbar order, with the label each one carries. */
const PAUSED_BUTTONS: Array<{ testId: string; label: string }> = [
  { testId: 'action-step-over-button', label: 'Step Over' },
  { testId: 'action-step-into-button', label: 'Step Into' },
  { testId: 'action-repeat-step-button', label: 'Repeat Step' },
  { testId: 'action-continue-button', label: 'Continue' },
  { testId: 'action-skip-block-button', label: 'Skip Block' },
  { testId: 'action-stop-button', label: 'Stop' },
  { testId: 'action-focus-current-button', label: 'Focus Current' },
]

interface ToolbarLayout {
  toolbarHeight: number
  canvasTop: number
  canvasHeight: number
  /** Each paused button on screen: its visible text and its accessible name. */
  buttons: Array<{ testId: string; text: string; name: string }>
}

async function readToolbar(page: Page): Promise<ToolbarLayout> {
  return page.getByTestId('canvas-toolbar').evaluate((bar, testIds) => {
    const canvas = document.querySelector('[data-testid="workflow-canvas"]') as HTMLElement
    const canvasBox = canvas.getBoundingClientRect()
    const buttons = testIds
      .map((testId) => bar.querySelector(`[data-testid="${testId}"]`) as HTMLElement | null)
      .filter((el): el is HTMLElement => el !== null && el.getBoundingClientRect().width > 0)
      .map((el) => ({
        testId: el.getAttribute('data-testid') ?? '',
        text: (el.innerText ?? '').trim(),
        name: (el.getAttribute('aria-label') ?? el.innerText ?? '').trim(),
      }))
    return {
      toolbarHeight: Math.round(bar.getBoundingClientRect().height),
      canvasTop: Math.round(canvasBox.top),
      canvasHeight: Math.round(canvasBox.height),
      buttons,
    }
  }, PAUSED_BUTTONS.map((button) => button.testId))
}

async function canvasHeight(page: Page): Promise<number> {
  return (await readToolbar(page)).canvasHeight
}

test.describe('V-DEBUG-PAUSED-TOOLBAR-WRAP: one row, icon-only when the labels do not fit', () => {
  test.use({ viewport: { width: 1280, height: 720 } })

  test('paused at 1280px the seven buttons are icon-only on one 48px row with their labels as names and tooltips; at 1440px and 1920px they show their labels; the canvas never changes height', async ({
    page,
  }) => {
    await importAndNavigate(page, {
      name: 'zz-paused-toolbar-wrap',
      version: '1.0.0',
      description: 'A Log, a short Delay and a Log for a paused Debug run',
      workflow: {
        nodes: [
          logNode(FIRST, 'First log', "'first'", { x: 300, y: 120 }),
          delayNode(HOLD, 'Hold', 3_000, { x: 300, y: 260 }),
          logNode(SECOND, 'Second log', "'second'", { x: 300, y: 400 }),
        ],
        edges: [
          startEdge(FIRST),
          { id: 'e-wrap-1-hold', source: FIRST, target: HOLD },
          { id: 'e-wrap-hold-2', source: HOLD, target: SECOND },
        ],
      },
      variables: {},
      metadata: {},
    })
    await drawInPictureFont(page)
    await selectEnvironment(page)
    const idleHeight = await canvasHeight(page)
    await setDebugOption(page, 'first', true)
    await startDebugRun(page)
    await expectPausedAt(page, FIRST, 30_000)

    const narrow = await readToolbar(page)
    await test.step('1280px: one 48px row, every paused button icon-only and named by its label', async () => {
      expect(narrow.buttons.map((button) => button.testId), 'every paused button is on screen').toEqual(
        PAUSED_BUTTONS.map((button) => button.testId),
      )
      expect(narrow.toolbarHeight, 'the toolbar stays one row').toBe(ROW_HEIGHT)
      for (const button of narrow.buttons) {
        const label = PAUSED_BUTTONS.find((entry) => entry.testId === button.testId)!.label
        expect(button.text, `${label} shows no text at 1280px`).toBe('')
        await expect(page.getByTestId(button.testId), `${label} keeps its label as its name`).toHaveAccessibleName(label)
      }
      expect(narrow.canvasHeight, 'the canvas keeps its height when the run pauses').toBe(idleHeight)
    })

    await test.step('1280px: each icon-only button shows its label as a tooltip', async () => {
      for (const { testId, label } of PAUSED_BUTTONS) {
        await page.getByTestId(testId).hover()
        await waitForTooltipText(page, label, `${label} tooltip`, 5_000)
      }
      await page.mouse.move(0, 0)
    })

    await page.setViewportSize({ width: 1440, height: 720 })
    await test.step('1440px: the seven labels still fit beside Runtime Options, with Save and Edit as icons', async () => {
      await expect(runtimeOptionsButton(page)).toBeVisible()
      await expect
        .poll(async () => (await readToolbar(page)).buttons.map((button) => button.text))
        .toEqual(PAUSED_BUTTONS.map((button) => button.label))
      expect((await readToolbar(page)).toolbarHeight, 'one row at 1440px').toBe(ROW_HEIGHT)
      for (const name of ['Save', 'Edit']) {
        const button = page.getByTestId('toolbar-left-group').getByRole('button', { name, exact: true })
        await button.hover()
        await waitForTooltipText(page, name, `${name} tooltip`, 5_000)
      }
    })

    await page.setViewportSize({ width: 1920, height: 720 })
    await test.step('1920px: one 48px row with every label shown', async () => {
      await expect
        .poll(async () => (await readToolbar(page)).buttons.map((button) => button.text))
        .toEqual(PAUSED_BUTTONS.map((button) => button.label))
      expect((await readToolbar(page)).toolbarHeight, 'one row at 1920px').toBe(ROW_HEIGHT)
    })

    await page.setViewportSize({ width: 1280, height: 720 })
    await expect.poll(async () => (await readToolbar(page)).buttons.every((button) => button.text === '')).toBe(true)

    await test.step('the canvas keeps its height through the resume and the end of the run', async () => {
      await expectPausedAt(page, FIRST)
      await clickContinue(page)
      await waitForStatus(page, 'running', 10_000)
      expect(await canvasHeight(page), 'the canvas keeps its height while running').toBe(idleHeight)
      await waitForStatus(page, 'passed', 30_000)
      await expect(page.getByTestId(`workflow-node-${SECOND}`)).toHaveAttribute('data-execution-status', 'success')
      expect(await canvasHeight(page), 'the canvas keeps its height after the run').toBe(idleHeight)
    })
  })
})
