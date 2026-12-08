/** The run-state ring around a canvas Block and the card layout it leaves alone (REQ-3.2.2.16, CANVAS-81). */

import { expect, type Locator, type Page } from './playwright-fixtures'

/** The status colors a finished or running Block's ring shows. */
export const RING_COLOR = {
  running: 'rgb(59, 130, 246)',
  success: 'rgb(34, 197, 94)',
  failed: 'rgb(239, 68, 68)',
} as const

/** The Block card: the element the ring sits around. */
export function blockCard(page: Page, nodeId: string): Locator {
  return page.locator(`[data-testid="workflow-node-${nodeId}"]`)
}

/** The decorative ring element of one Block. */
export function runRing(page: Page, nodeId: string): Locator {
  return page.locator(`[data-testid="node-run-ring-${nodeId}"]`)
}

/** The amber of the breadcrumb's paused dot (CANVAS-79), read while a run is paused. */
export async function pausedAmber(page: Page): Promise<string> {
  const dot = page.locator('[data-testid="workflow-status"] span.rounded-full').first()
  await expect(dot, 'the breadcrumb dot is the paused amber').toHaveClass(/bg-amber-500/)
  return dot.evaluate((el) => getComputedStyle(el).backgroundColor)
}

interface RingOutset {
  top: number
  right: number
  bottom: number
  left: number
}

/** How far, in canvas px, the ring's box reaches past the card's box on each side; null with no ring. */
async function ringOutset(page: Page, nodeId: string): Promise<RingOutset | null> {
  return page.evaluate((id) => {
    const card = document.querySelector(`[data-testid="workflow-node-${id}"]`)
    const ring = document.querySelector(`[data-testid="node-run-ring-${id}"]`)
    const viewport = document.querySelector('[data-testid="workflow-canvas"] .react-flow__viewport') as HTMLElement | null
    if (!card || !ring || !viewport) return null
    const zoom = Number(/scale\(([\d.]+)\)/.exec(viewport.style.transform)?.[1] ?? 1)
    const c = card.getBoundingClientRect()
    const r = ring.getBoundingClientRect()
    const round = (value: number) => Math.round((value / zoom) * 10) / 10
    return {
      top: round(c.top - r.top),
      right: round(r.right - c.right),
      bottom: round(r.bottom - c.bottom),
      left: round(c.left - r.left),
    }
  }, nodeId)
}

/** The Block shows a `width` px ring of `color` wholly outside its card, and the outer node box has no border. */
export async function expectRing(page: Page, nodeId: string, width: number, color: string): Promise<void> {
  const ring = runRing(page, nodeId)
  await expect(ring, 'the Block shows its run-state ring').toBeVisible({ timeout: 30_000 })
  await expect(ring, 'the ring is decorative').toHaveAttribute('aria-hidden', 'true')
  await expect(ring, `the ring is ${width} px`).toHaveCSS('border-top-width', `${width}px`)
  await expect(ring).toHaveCSS('border-top-style', 'solid')
  await expect(ring, 'the ring shows the state color').toHaveCSS('border-top-color', color)
  await expect(blockCard(page, nodeId), 'the outer node box carries no border').toHaveCSS('border-top-width', '0px')
  await expect
    .poll(async () => {
      const outset = await ringOutset(page, nodeId)
      return outset !== null && Object.values(outset).every((side) => Math.abs(side - width) <= 0.6)
    }, { message: `the ring sits ${width} px outside the card on every side` })
    .toBe(true)
}

/** The Block shows no run-state ring, and its outer node box has no border. */
export async function expectNoRing(page: Page, nodeId: string): Promise<void> {
  await expect(blockCard(page, nodeId)).toBeVisible()
  await expect
    .poll(async () =>
      page.evaluate((id) => {
        const ring = document.querySelector(`[data-testid="node-run-ring-${id}"]`)
        if (!ring) return false
        const style = getComputedStyle(ring)
        return style.borderTopWidth !== '0px' && style.visibility === 'visible' && style.display !== 'none'
      }, nodeId),
    { message: 'no run-state ring shows' })
    .toBe(false)
  await expect(blockCard(page, nodeId), 'the outer node box carries no border').toHaveCSS('border-top-width', '0px')
}

/** Where a Block's text sits, in canvas px from the card's top left, and how its description breaks. */
export interface CardLayout {
  cardHeight: number
  nameLeft: number
  nameTop: number
  descriptionLeft: number
  descriptionTop: number
  descriptionWidth: number
  descriptionLines: string[]
  bodyBorder: string
}

/** Read the card layout of Block `nodeId` whose name reads `name`. */
export async function cardLayout(page: Page, nodeId: string, name: string): Promise<CardLayout> {
  const layout = await page.evaluate(
    ({ id, label }) => {
      const card = document.querySelector(`[data-testid="workflow-node-${id}"]`) as HTMLElement | null
      const viewport = document.querySelector('[data-testid="workflow-canvas"] .react-flow__viewport') as HTMLElement | null
      if (!card || !viewport) return null
      const zoom = Number(/scale\(([\d.]+)\)/.exec(viewport.style.transform)?.[1] ?? 1)
      const nameEl = Array.from(card.querySelectorAll('span')).find((el) => el.textContent === label)
      const description = card.querySelector('[data-testid="node-description"]') as HTMLElement | null
      const body = card.querySelector(`[data-testid="workflow-node-body-${id}"]`) as HTMLElement | null
      if (!nameEl || !description || !body) return null
      const c = card.getBoundingClientRect()
      const n = nameEl.getBoundingClientRect()
      const d = description.getBoundingClientRect()
      const round = (value: number) => Math.round((value / zoom) * 10) / 10
      // Group the description's characters by the line box each one lands on.
      const lines: string[] = []
      let lastTop: number | null = null
      const text = description.firstChild
      if (text && text.nodeType === Node.TEXT_NODE) {
        const content = text.textContent ?? ''
        const range = document.createRange()
        for (let i = 0; i < content.length; i += 1) {
          range.setStart(text, i)
          range.setEnd(text, i + 1)
          const rect = range.getClientRects()[0]
          if (!rect) continue
          if (lastTop === null || Math.abs(rect.top - lastTop) > 2) {
            lines.push('')
            lastTop = rect.top
          }
          lines[lines.length - 1] += content[i]
        }
      }
      const style = getComputedStyle(body)
      return {
        cardHeight: round(c.height),
        nameLeft: round(n.left - c.left),
        nameTop: round(n.top - c.top),
        descriptionLeft: round(d.left - c.left),
        descriptionTop: round(d.top - c.top),
        descriptionWidth: round(d.width),
        descriptionLines: lines.map((line) => line.trim()),
        bodyBorder: `${style.borderTopWidth} ${style.borderRightWidth} ${style.borderLeftWidth} ${style.borderTopColor}`,
      }
    },
    { id: nodeId, label: name },
  )
  expect(layout, `Block ${nodeId} shows its name ${name} and its description`).not.toBeNull()
  return layout as CardLayout
}
