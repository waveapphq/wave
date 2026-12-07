// @vitest-environment node
/**
 * fitCanvas - the canvas fit behind every fit request.
 *
 * A plain request fits the rendered nodes with the canvas padding. A watched
 * build's request fits its finished bounds together with what the canvas
 * already shows (the Start node); a finished test too big for the smallest zoom
 * starts at that zoom on its top instead (WATCH-8).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { CANVAS_FIT_PADDING, fitCanvas } from '@/features/workbench/common/canvas/workflow-canvas/use-canvas-fitview'

const SIZE = { width: 1000, height: 600, minZoom: 0.5, maxZoom: 2 }
const START = { x: -50, y: 0, width: 100, height: 44 }

const flow = {
  fitView: vi.fn(),
  fitBounds: vi.fn(),
  setViewport: vi.fn(),
  getNodes: vi.fn(),
  getNodesBounds: vi.fn(),
}

beforeEach(() => {
  vi.clearAllMocks()
  flow.getNodes.mockReturnValue([{ id: 'start-node' }])
  flow.getNodesBounds.mockReturnValue(START)
})

describe('fitCanvas', () => {
  it('fits the rendered nodes with the canvas padding by default', () => {
    fitCanvas(flow, SIZE, null)

    expect(flow.fitView).toHaveBeenCalledWith({ padding: 0.2, duration: 200 })
  })

  it('honors the requested padding and duration', () => {
    fitCanvas(flow, SIZE, { padding: 0.5, duration: 0 })

    expect(flow.fitView).toHaveBeenCalledWith({ padding: 0.5, duration: 0 })
  })

  it("fits a build's finished bounds together with the Start node", () => {
    fitCanvas(flow, SIZE, { duration: 0, bounds: { x: -80, y: 140, width: 160, height: 353 } })

    expect(flow.getNodesBounds).toHaveBeenCalledWith([{ id: 'start-node' }])
    expect(flow.fitBounds).toHaveBeenCalledWith(
      { x: -80, y: 0, width: 160, height: 493 },
      { padding: 0.2, duration: 0 },
    )
    expect(flow.fitView).not.toHaveBeenCalled()
    expect(flow.setViewport).not.toHaveBeenCalled()
  })

  it('starts a finished test too tall for the smallest zoom on its top, at that zoom', () => {
    fitCanvas(flow, SIZE, { duration: 0, bounds: { x: -80, y: 140, width: 160, height: 2860 } })

    expect(flow.setViewport).toHaveBeenCalledWith({ x: 500, y: 50, zoom: 0.5 }, { duration: 0 })
    expect(flow.fitBounds).not.toHaveBeenCalled()
    expect(flow.fitView).not.toHaveBeenCalled()
  })

  it('fits the bounds alone while the canvas shows nothing yet', () => {
    flow.getNodes.mockReturnValue([])

    fitCanvas(flow, SIZE, { duration: 0, bounds: { x: -80, y: 140, width: 160, height: 353 } })

    expect(flow.getNodesBounds).not.toHaveBeenCalled()
    expect(flow.fitBounds).toHaveBeenCalledWith(
      { x: -80, y: 140, width: 160, height: 353 },
      { padding: 0.2, duration: 0 },
    )
  })
})

const SRC = resolve(__dirname, '..', '..', '..', '..', '..', '..', 'src')

/** Every place that asks the canvas for a fit, relative to frontend/src. */
const FIT_CALL_SITES = [
  'features/workbench/common/canvas/workflow-canvas/canvas.tsx',
  'features/workbench/common/canvas/menus/canvas-context-menu.tsx',
  'features/workbench/live/use-load-test.ts',
  'features/workbench/live/use-test-lifecycle.ts',
  'features/workbench/live/use-test-save.ts',
  'features/workbench/live/use-validation.ts',
  'features/workbench/live/use-test-close.ts',
  'features/workbench/live/use-function-view-leave.ts',
  'features/workbench/live/deleted-test-dismiss.ts',
  'features/workbench/history/container.tsx',
  'features/workbench/hooks/use-follow-changes.ts',
  'features/workbench/hooks/use-session-ownership.ts',
  'features/functions/canvas/use-function-view.ts',
]

describe('one Fit View padding (REQ-3.1.1.1)', () => {
  it('holds the padding 0.2 in one constant', () => {
    expect(CANVAS_FIT_PADDING).toBe(0.2)
  })

  it.each(FIT_CALL_SITES)('%s passes no padding number of its own', (path) => {
    const source = readFileSync(resolve(SRC, path), 'utf8')
    expect(source).toMatch(/requestFitView|fitView|Controls/)

    expect(source).not.toMatch(/padding:\s*\d/)
  })
})
