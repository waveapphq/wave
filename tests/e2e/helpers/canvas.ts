import { expect, type Locator, type Page } from '@playwright/test'

/**
 * Map from search term (what a test types into the palette search box) to
 * the data-testid the palette gives its rendered item. Kept here so every
 * palette-drag call site uses the same convention. For search terms not in
 * this map, the helper falls through to `palette-item-<searchTerm>` which
 * covers controls/plugins whose testid equals their term (e.g. 'assert',
 * 'delay', 'halt', 'for', 'while').
 */
const PALETTE_TESTID_MAP: Record<string, string> = {
  // Plugins whose friendly term differs from their testid suffix.
  'http': 'palette-item-http-client',
  'sql': 'palette-item-sql-client',
  'if': 'palette-item-if-else',
  'shell script': 'palette-item-shell-script',
  'try': 'palette-item-try-catch-finally',
  'for each': 'palette-item-for-each',
  'xml': 'palette-item-xml-parser',
  'json': 'palette-item-json-parser',
}

/**
 * Expand the palette if it is collapsed. Idempotent.
 */
export async function expandPalette(page: Page): Promise<void> {
  const palette = page.locator('[data-testid="block-palette"]')
  const state = await palette.getAttribute('data-state')
  if (state === 'collapsed') {
    await page.locator('[data-testid="palette-expand-button"]').click()
    await expect(palette).toHaveAttribute('data-state', 'expanded')
    // The palette shares the row with the canvas, so this resized the canvas.
    await waitForCanvasBoxStable(page)
  }
}

/**
 * Spec for which palette item to drag. Callers pass either:
 *   - a short string (e.g. 'if', 'shell script') that the helper resolves via
 *     PALETTE_TESTID_MAP. This is what most tests use.
 *   - an object { term, testId } for cases where the text typed into the
 *     search box differs from the palette item's testid suffix, e.g. you
 *     want to type "try" to filter but click the `palette-item-try-catch-finally`
 *     result. Passing both explicitly avoids the helper guessing wrong.
 */
export type PaletteDragSpec = string | { term: string; testId: string }

type DropProbe = { dragstart: boolean; accepted: boolean; drop: boolean; dragend: boolean }

/** Record whether the next drag starts, its last dragover was accepted, a drop reached the page, and it ended. */
async function armDropProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __waveDropProbe?: DropProbe; __waveDropProbeOff?: () => void }
    w.__waveDropProbeOff?.()
    const probe: DropProbe = { dragstart: false, accepted: false, drop: false, dragend: false }
    const mark = (e: Event) => {
      probe[e.type as 'dragstart' | 'drop' | 'dragend'] = true
    }
    // Bubble phase on window runs after the canvas's onDragOver, so it sees that handler's verdict.
    const over = (e: DragEvent) => {
      probe.accepted = e.defaultPrevented && e.dataTransfer?.dropEffect === 'move'
    }
    const types = ['dragstart', 'drop', 'dragend'] as const
    for (const type of types) window.addEventListener(type, mark, true)
    window.addEventListener('dragover', over)
    w.__waveDropProbe = probe
    w.__waveDropProbeOff = () => {
      for (const type of types) window.removeEventListener(type, mark, true)
      window.removeEventListener('dragover', over)
    }
  })
}

/** 'lost' only when the canvas accepted the drag and no drop reached the page; anything else unclear is 'unknown'. */
async function dropOutcome(page: Page): Promise<'dropped' | 'lost' | 'unknown'> {
  try {
    const handle = await page.waitForFunction(
      () => {
        const p = (window as unknown as { __waveDropProbe?: DropProbe }).__waveDropProbe
        if (!p?.dragstart) return 'unknown'
        if (p.drop) return 'dropped'
        if (!p.dragend) return false
        return p.accepted ? 'lost' : 'unknown'
      },
      undefined,
      { timeout: 1000 },
    )
    return (await handle.jsonValue()) as 'dropped' | 'lost' | 'unknown'
  } catch {
    return 'unknown'
  }
}

/** Keep a drag on its target with four small moves, ending on it, so the canvas redraws before the release. */
async function restDragAt(page: Page, target: { x: number; y: number }): Promise<void> {
  for (const offset of [1, 0, 1, 0]) {
    // The canvas reads the drag at most every 32 ms, so each move waits that out and then one full frame.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const start = performance.now()
          const tick = () => {
            if (performance.now() - start > 40) requestAnimationFrame(() => resolve())
            else requestAnimationFrame(tick)
          }
          requestAnimationFrame(tick)
        })
    )
    await page.mouse.move(target.x + offset, target.y)
  }
}

/** Drag a source to a point of the canvas once: five pointer steps, a rest on the target, the release. */
async function dragOnceTo(
  page: Page,
  source: Locator,
  canvas: Locator,
  targetPosition: { x: number; y: number }
): Promise<void> {
  await source.hover({ force: true })
  const origin = await canvas.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { x: r.x + el.clientLeft, y: r.y + el.clientTop }
  })
  const target = { x: origin.x + targetPosition.x, y: origin.y + targetPosition.y }
  await page.mouse.down()
  await page.mouse.move(target.x, target.y, { steps: 5 })
  await restDragAt(page, target)
  await page.mouse.up()
}

/** Drag a palette item onto the canvas in five pointer steps, rest on the target and wait for the new Block; one attempt. */
export async function dragPaletteItemToCanvas(
  page: Page,
  spec: PaletteDragSpec,
  targetPosition: { x: number; y: number }
): Promise<void> {
  const searchTerm = typeof spec === 'string' ? spec : spec.term
  const paletteTestId =
    typeof spec === 'string'
      ? (PALETTE_TESTID_MAP[spec] ?? `palette-item-${spec}`)
      : spec.testId

  const canvas = page.locator('[data-testid="workflow-canvas"]')
  // `workflow-node-*` covers standard control/plugin nodes; `note-node-*`
  // covers Note annotations (which don't mount as workflow nodes). Each
  // workflow node renders BOTH an outer wrapper (`workflow-node-<id>`) and
  // an inner body button (`workflow-node-body-<id>`); count only the outer
  // wrapper via the `[data-nodetype]` attribute (only the wrapper carries
  // that attribute). The selector union lets the helper verify node
  // creation across both kinds without the caller having to tell us which
  // kind was dragged.
  const createdNodes = page.locator(
    '[data-testid^="workflow-node-"][data-nodetype], [data-testid^="note-node-"]'
  )
  const nodesBefore = await createdNodes.count()

  await expandPalette(page)
  // `fill()` clears the input itself; an extra `fill('')` would re-render the filtered palette once more.
  await page.locator('[data-testid="palette-search-input"]').fill(searchTerm)

  const paletteItem = page.locator(`[data-testid="${paletteTestId}"]`)
  await expect(paletteItem).toBeVisible({ timeout: 5000 })
  // Frame 1 lets React commit the filter result; frame 2 lets that commit paint before the drag.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  )
  await armDropProbe(page)
  await dragOnceTo(page, paletteItem, canvas, targetPosition)
  if ((await dropOutcome(page)) === 'lost') {
    throw new Error('dragPaletteItemToCanvas: the canvas accepted the drag but no drop reached the page')
  }
  await expect(createdNodes, 'the drop adds one Block').toHaveCount(nodesBefore + 1)
}

/** Drag a source that is not a palette filter result (the New Function handle, a library card) in five pointer steps and rest on the target; one attempt. */
export async function dragSourceToCanvas(
  page: Page,
  source: Locator,
  targetPosition: { x: number; y: number }
): Promise<void> {
  const canvas = page.locator('[data-testid="workflow-canvas"]')
  const createdNodes = page.locator(
    '[data-testid^="workflow-node-"][data-nodetype]'
  )
  const before = await createdNodes.count()

  await source.scrollIntoViewIfNeeded().catch(() => {})
  await source.waitFor({ state: 'attached', timeout: 5_000 })
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  )
  await dragOnceTo(page, source, canvas, targetPosition)
  await expect(createdNodes, 'the drop adds one Block').toHaveCount(before + 1)
}

const CANVAS_SELECTOR = '[data-testid="workflow-canvas"]'
const VIEWPORT_SELECTOR = `${CANVAS_SELECTOR} .react-flow__viewport`

/**
 * One frame-accurate settle loop, shared by the canvas geometry waits.
 *
 * Samples on `requestAnimationFrame` inside the page rather than over the
 * protocol, so the settling commit is seen on the frame it lands. Resolves as
 * soon as the sampled value holds still for `stableFrames`, and on give-up
 * resolves anyway, leaving the caller exactly where it would have been without
 * the wait.
 */
async function settleCanvasGeometry(
  page: Page,
  kind: 'viewport' | 'box',
  timeout: number,
): Promise<void> {
  // Best-effort by contract: a context torn down mid-settle leaves the caller
  // exactly where the give-up path does, so it must not fail the test.
  await page.evaluate(
    ({ kind, canvasSelector, viewportSelector, timeout, stableFrames }) =>
      new Promise<void>((resolve) => {
        const read = () => {
          if (kind === 'viewport') {
            const el = document.querySelector(viewportSelector)
            return el ? getComputedStyle(el).transform : null
          }
          const el = document.querySelector(canvasSelector)
          if (!el) return null
          const r = el.getBoundingClientRect()
          return `${r.x},${r.y},${r.width},${r.height}`
        }
        let last = read()
        // No canvas mounted (placeholder pages) - nothing can shift.
        if (last === null) {
          resolve()
          return
        }
        // React Flow's fit is a no-op on an empty node set, so for those the
        // untouched identity transform IS the settled state, not a pending fit.
        const unfitted =
          kind === 'viewport' && document.querySelector('.react-flow__node')
            ? new Set(['none', 'matrix(1, 0, 0, 1, 0, 0)'])
            : new Set<string>()

        let stable = 0
        let done = false
        const finish = () => {
          if (done) return
          done = true
          clearTimeout(guard)
          resolve()
        }
        // rAF stops in a throttled renderer; the timer keeps the wait bounded.
        const guard = setTimeout(finish, timeout + 500)
        const deadline = performance.now() + timeout

        const tick = () => {
          if (done) return
          const now = read()
          if (now === null) {
            finish()
            return
          }
          stable = now === last ? stable + 1 : 0
          last = now
          if ((stable >= stableFrames && !unfitted.has(now)) || performance.now() >= deadline) {
            finish()
            return
          }
          requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }),
    {
      kind,
      canvasSelector: CANVAS_SELECTOR,
      viewportSelector: VIEWPORT_SELECTOR,
      timeout,
      stableFrames: 3,
    },
  ).catch(() => {})
}

/**
 * Wait for the React Flow viewport transform to stop changing.
 *
 * React Flow queues `fitView` and applies it only once every node is measured,
 * which lands AFTER the loading overlay is dismissed. Any bounding box read in
 * that window is stale by the pan and zoom the fit is about to apply, so a drag
 * to those coordinates hits the wrong place.
 */
export async function waitForViewportSettled(page: Page, timeout = 2000): Promise<void> {
  await settleCanvasGeometry(page, 'viewport', timeout)
}

/**
 * Wait for the canvas element's own rect to stop changing.
 *
 * The palette, console and Variable Manager share a resizable row with the
 * canvas, so collapsing or expanding one moves the canvas origin and resizes
 * it over more than one commit. Every screen coordinate derived from the
 * canvas rect is stale until that lands, which the viewport settle cannot see
 * because the React Flow transform does not change. Call this after toggling
 * a panel, once the panel's own `data-state` proves the toggle committed.
 */
export async function waitForCanvasBoxStable(page: Page, timeout = 1500): Promise<void> {
  await settleCanvasGeometry(page, 'box', timeout)
}

/** Fit the canvas when the point `gap` px below the target's bottom middle, `dx` px aside, is off the visible canvas. */
export async function bringDropPointIntoView(page: Page, target: Locator, gap: number, dx = 0): Promise<void> {
  const isOnCanvas = async (): Promise<boolean> => {
    const box = await target.boundingBox()
    const canvas = await page.locator(CANVAS_SELECTOR).boundingBox()
    if (!box || !canvas) throw new Error('the drop target and the canvas must have boxes')
    const x = box.x + box.width / 2 + dx
    const y = box.y + box.height + gap
    return x > canvas.x && x < canvas.x + canvas.width && y > canvas.y && y < canvas.y + canvas.height
  }
  if (await isOnCanvas()) return
  await page.locator('.react-flow__controls-fitview').click()
  await waitForViewportSettled(page)
  await expect.poll(isOnCanvas, { message: 'the drop point is on the visible canvas' }).toBe(true)
}

/** Flow px below a dot where a new Block's center goes: its top clears the dot, and the dot is still near enough to link. */
const DROP_CENTER_GAP = 72

/** Bring the drop point below `dot` into view and return its distance in screen px; a dropped Block has its center at the pointer. */
export async function dropGap(page: Page, dot: Locator): Promise<number> {
  const gap = async () => Math.round(DROP_CENTER_GAP * (await readViewport(page)).zoom)
  await bringDropPointIntoView(page, dot, await gap())
  return gap()
}

/** The canvas point `gap` flow px below the target's bottom middle and `dx` flow px aside, with the canvas's size and zoom. */
export async function measurePointBelow(
  page: Page,
  target: Locator,
  gap: number,
  dx: number,
): Promise<{ x: number; y: number; width: number; height: number; zoom: number }> {
  const { zoom } = await readViewport(page)
  const box = await target.boundingBox()
  const canvas = await page.locator(CANVAS_SELECTOR).boundingBox()
  if (!box || !canvas) throw new Error('the drop target and the canvas must have boxes')
  return {
    x: box.x + box.width / 2 + dx * zoom - canvas.x,
    y: box.y + box.height + gap * zoom - canvas.y,
    width: canvas.width,
    height: canvas.height,
    zoom,
  }
}

/** Bring the point `gap` flow px below the target, `dx` flow px aside, into view and return it from the canvas's top left. */
export async function pointBelow(
  page: Page,
  target: Locator,
  gap = DROP_CENTER_GAP,
  dx = 0,
): Promise<{ x: number; y: number }> {
  let at = await measurePointBelow(page, target, gap, dx)
  const isOnCanvas = () => at.x > 0 && at.x < at.width && at.y > 0 && at.y < at.height
  if (!isOnCanvas()) {
    await page.locator('.react-flow__controls-fitview').click()
    await waitForViewportSettled(page)
    await expect
      .poll(
        async () => {
          at = await measurePointBelow(page, target, gap, dx)
          return isOnCanvas()
        },
        { message: 'the drop point is on the visible canvas' },
      )
      .toBe(true)
  }
  return { x: at.x, y: at.y }
}

/**
 * Wait for canvas page to finish loading.
 * This helper waits for the canvas layout to be visible and ready for interaction.
 */
export async function waitForCanvasLoad(page: Page): Promise<void> {
  // Wait for the canvas page container to be visible
  // With fullyParallel and 8 workers, many tests hit /workbench concurrently.
  // The Vite dev server + React hydration can take longer under parallel load.
  // 30s gives headroom without slowing passing tests (resolves on first match).
  await expect(page.locator('[data-testid="canvas-page"]')).toBeVisible({ timeout: 30000 })

  // Wait for loading to complete - no skeletons should be present
  await expect(page.locator('[data-skeleton]')).toHaveCount(0, { timeout: 15_000 })

  // Wait for canvas to be ready (overlay dismissed, pointer events enabled)
  await waitForCanvasReady(page)

  // The overlay lifts while the fit is still queued, so settle the viewport
  // before the caller reads any coordinate off the canvas.
  await waitForViewportSettled(page)
}

/**
 * Intercept session recovery to prevent stale cross-worker sessions from
 * triggering a failed test load. Under parallel load, another worker may
 * create a backend workbench session whose test is later deleted; without
 * this interception, session recovery shows the "No Longer Available" window that
 * blocks all canvas interaction. Call before any navigation to /workbench.
 */
export async function stubSessionRecovery(page: Page): Promise<void> {
  await page.route('**/workbench/session', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: null }),
    })
  )
}

/**
 * Answer the two reads a Test invented with `page.route` cannot serve: the
 * load-time validation and the post-save sealed-secret re-read. The real
 * backend never stored the id, so both fail, and a failed read blocks the
 * canvas: the load-time one also stops the canvas ever reporting itself ready.
 * Named ids only, so a real seeded Test in the same spec is untouched. Call it
 * FIRST, before the spec registers its own handlers, so anything the spec
 * answers for itself still wins.
 */
export async function mockInventedTestReads(
  page: Page,
  testIds: readonly string[],
): Promise<void> {
  for (const testId of testIds) {
    await page.route(`**/tests/${testId}/validate**`, async (route) => {
      if (route.request().method() !== 'POST') {
        await route.fallback()
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { fatal: false, errors: [], warnings: [] } }),
      })
    })
    await page.route(`**/tests/${testId}/workflow`, async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback()
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { nodes: [], edges: [] } }),
      })
    })
  }
}

/**
 * Wait for sidebar to be visible and ready.
 * Note: Sidebar collapse state depends on viewport width (1200px threshold),
 * not route type. Canvas routes don't auto-collapse the sidebar.
 */
export async function waitForSidebarReady(page: Page): Promise<void> {
  const sidebar = page.locator('[data-testid="sidebar"]')
  await expect(sidebar).toBeVisible()
}

/**
 * Wait for canvas toolbar to be visible and ready.
 */
export async function waitForCanvasToolbar(page: Page): Promise<void> {
  await expect(page.locator('[data-testid="canvas-toolbar"]')).toBeVisible()
}

/**
 * Wait for canvas breadcrumb bar to be visible.
 */
export async function waitForCanvasBreadcrumb(page: Page): Promise<void> {
  await expect(page.locator('[data-testid="canvas-breadcrumb"]')).toBeVisible()
}

/**
 * Wait for canvas empty state components to be visible.
 */
export async function waitForCanvasEmptyState(page: Page): Promise<void> {
  // Wait for start node to be visible
  await expect(page.locator('[data-testid="start-node"]')).toBeVisible()

  // Wait for onboarding placeholder to be visible
  await expect(page.locator('[data-testid="onboarding-placeholder"]')).toBeVisible()
}

/** Wait for the canvas loading overlay to mount and to become transparent and non-interactive. */
export async function waitForCanvasReady(page: Page): Promise<void> {
  const overlay = page.locator('[data-testid="canvas-loading-overlay"]')
  await expect(overlay).toBeAttached({ timeout: 30000 })
  await expect(overlay).toHaveClass(/pointer-events-none/, { timeout: 30000 })
}

/** Open a workflow node's kebab menu, retrying the trigger click until the Radix menu appears. */
export async function openNodeKebab(page: Page, nodeId: string): Promise<Locator> {
  const node = page.locator(`[data-testid="workflow-node-${nodeId}"]`)
  await expect(node).toBeVisible()
  const kebab = node.locator('[data-testid="node-kebab"]')
  const menu = page.locator('[role="menu"]')
  await expect(async () => {
    await kebab.click()
    await expect(menu).toBeVisible({ timeout: 1000 })
  }).toPass({ timeout: 15000 })
  return menu
}

/** Click an item of a node's kebab menu, retrying if a re-render closes it, and wait for the menu to go. */
export async function clickNodeKebabItem(
  page: Page,
  nodeId: string,
  itemName: string | RegExp,
): Promise<void> {
  const node = page.locator(`[data-testid="workflow-node-${nodeId}"]`)
  await expect(node).toBeVisible()
  const kebab = node.locator('[data-testid="node-kebab"]')
  const item = page.locator('[role="menu"]').getByRole('menuitem', { name: itemName })
  await expect(async () => {
    await kebab.click()
    await item.click({ timeout: 2000 })
  }).toPass({ timeout: 15000 })
  // The menu holds the page's clicks until it has faded out.
  await expect(page.locator('[role="menu"]')).toHaveCount(0)
}

/** Open a node's kebab and assert a menu item is present, retrying the open so a
 *  post-edit-mode re-render that closes the menu doesn't flake the assertion. */
export async function expectNodeKebabItem(
  page: Page,
  nodeId: string,
  itemName: string | RegExp,
): Promise<void> {
  const node = page.locator(`[data-testid="workflow-node-${nodeId}"]`)
  await expect(node).toBeVisible()
  const kebab = node.locator('[data-testid="node-kebab"]')
  const item = page.locator('[role="menu"]').getByRole('menuitem', { name: itemName })
  await expect(async () => {
    await kebab.click()
    await expect(item).toBeVisible({ timeout: 2000 })
  }).toPass({ timeout: 15000 })
}

/** The canvas viewport: pan in screen px and zoom, read from React Flow's transform. */
export interface CanvasViewport {
  x: number
  y: number
  zoom: number
}

/** Read the canvas viewport once. */
export async function readViewport(page: Page): Promise<CanvasViewport> {
  const transform = await page.locator(VIEWPORT_SELECTOR).evaluate((el) => (el as HTMLElement).style.transform)
  const translate = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(transform)
  const scale = /scale\(([\d.]+)\)/.exec(transform)
  return {
    x: Number(translate?.[1] ?? 0),
    y: Number(translate?.[2] ?? 0),
    zoom: Number(scale?.[1] ?? 1),
  }
}

/** Zoom the canvas to `zoom` with the wheel over its center, settling after each turn. */
export async function zoomCanvasTo(page: Page, zoom: number): Promise<void> {
  const canvas = await page.locator(CANVAS_SELECTOR).boundingBox()
  expect(canvas, 'the canvas has a box').toBeTruthy()
  await page.mouse.move(canvas!.x + canvas!.width / 2, canvas!.y + canvas!.height / 2)
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const current = (await readViewport(page)).zoom
    if (Math.abs(current - zoom) / zoom < 0.005) return
    // d3-zoom scales by 2^(-deltaY * 0.002) per pixel-mode wheel event.
    await page.mouse.wheel(0, -Math.log2(zoom / current) / 0.002)
    await waitForViewportSettled(page)
  }
  await expect.poll(async () => (await readViewport(page)).zoom, { message: `the canvas zooms to ${zoom}` }).toBeCloseTo(zoom, 2)
}

/** A point of the canvas, given from its top left, in page px. */
export async function canvasPagePoint(page: Page, position: { x: number; y: number }): Promise<{ x: number; y: number }> {
  const origin = await page.locator(CANVAS_SELECTOR).evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { x: r.x + el.clientLeft, y: r.y + el.clientTop }
  })
  return { x: origin.x + position.x, y: origin.y + position.y }
}

/** Press on `source` and drag it to a page point, keeping the button down so the drag stays in progress. */
export async function holdDragAt(page: Page, source: Locator, point: { x: number; y: number }): Promise<void> {
  await source.hover({ force: true })
  await page.mouse.down()
  await page.mouse.move(point.x, point.y, { steps: 5 })
  await restDragAt(page, point)
}

/** Move a held drag to a page point and rest there. */
export async function moveHeldDrag(page: Page, point: { x: number; y: number }): Promise<void> {
  await page.mouse.move(point.x, point.y, { steps: 5 })
  await restDragAt(page, point)
}

/** Release a held drag where the pointer rests. */
export async function releaseHeldDrag(page: Page): Promise<void> {
  await page.mouse.up()
}
