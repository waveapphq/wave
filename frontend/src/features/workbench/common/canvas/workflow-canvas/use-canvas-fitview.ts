/**
 * useCanvasFitView - runs the store's fit requests on the workflow canvas, after React Flow has rendered.
 */

import { useEffect, useCallback, useRef } from 'react'
import { useReactFlow, useStoreApi, type ReactFlowInstance, type Rect } from '@xyflow/react'
import { useWorkflowStore, type FitViewOptions } from '@/features/workbench/stores/workflow-store'
import { fitsCanvas, topFrame, unionRect, type CanvasSize } from '@/features/workbench/lib/build-view'

export const CANVAS_FIT_PADDING = 0.2
const FIT_DURATION_MS = 200

type RenderedFlow = Pick<ReactFlowInstance, 'getNodes' | 'getNodesBounds'>
type FitFlow = RenderedFlow & Pick<ReactFlowInstance, 'fitView' | 'fitBounds' | 'setViewport'>

/** A watched build's finished bounds with what the canvas already shows, and that shown part. */
export function buildTarget(flow: RenderedFlow, bounds: Rect): { target: Rect; shown: Rect } {
  const rendered = flow.getNodes()
  if (rendered.length === 0) return { target: bounds, shown: bounds }
  const shown = flow.getNodesBounds(rendered)
  return { target: unionRect(bounds, shown), shown }
}

/** Fit the rendered nodes, or a build's finished test: whole when it fits, else its top at the smallest zoom. */
export function fitCanvas(flow: FitFlow, size: CanvasSize, options: FitViewOptions | null): void {
  const padding = options?.padding ?? CANVAS_FIT_PADDING
  const duration = options?.duration ?? FIT_DURATION_MS
  if (!options?.bounds) {
    void flow.fitView({ padding, duration })
    return
  }
  const { target, shown } = buildTarget(flow, options.bounds)
  if (fitsCanvas(target, size, padding)) {
    void flow.fitBounds(target, { padding, duration })
  } else {
    void flow.setViewport(topFrame(target, shown, size, padding), { duration })
  }
}

/** The canvas menu, attaching to an assistant's run and turning Follow on ask with no options, and a watched build passes its bounds: those always fit. */
export function keepsRememberedView(options: FitViewOptions | null): boolean {
  return options !== null && !options.bounds
}

/**
 * Schedule a callback after three animation frames.
 * This ensures React reconciliation and React Flow layout are complete:
 * - First rAF: React has scheduled the update
 * - Second rAF: Browser has painted the new nodes
 * - Third rAF: React Flow's internal state is synchronized
 */
function scheduleAfterPaint(callback: () => void): void {
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      requestAnimationFrame(callback)
    })
  })
}

export function useCanvasFitView() {
  const flow = useReactFlow()
  const flowStore = useStoreApi()
  const fitViewRequested = useWorkflowStore((state) => state.fitViewRequested)
  const fitViewOptions = useWorkflowStore((state) => state.fitViewOptions)
  const isCanvasReady = useWorkflowStore((state) => state.isCanvasReady)
  const acknowledgeFitView = useWorkflowStore((state) => state.acknowledgeFitView)
  const setCanvasReady = useWorkflowStore((state) => state.setCanvasReady)
  const recallView = useWorkflowStore((state) => state.recallView)
  const rememberView = useWorkflowStore((state) => state.rememberView)
  const pendingRef = useRef(new Set<{ canceled: boolean }>())

  const executeFitView = useCallback(() => {
    const kept = keepsRememberedView(fitViewOptions) ? recallView() : null
    if (kept) void flow.setViewport(kept, { duration: 0 })
    else fitCanvas(flow, flowStore.getState(), fitViewOptions)
    // Shown before the request clears, so no render reads this fit as withdrawn.
    setCanvasReady(true)
    acknowledgeFitView()
    // A queued fit has not moved the view yet; the store remembers it when it does.
    if (!flowStore.getState().fitViewQueued) rememberView(flow.getViewport())
  }, [flow, flowStore, fitViewOptions, acknowledgeFitView, setCanvasReady, recallView, rememberView])

  useEffect(() => {
    if (!fitViewRequested) return
    const ticket = { canceled: false }
    pendingRef.current.add(ticket)
    scheduleAfterPaint(() => {
      pendingRef.current.delete(ticket)
      if (!ticket.canceled) executeFitView()
    })
  }, [fitViewRequested, executeFitView])

  // A load or reset that hid the canvas withdrew every fit asked before it; a fit that ran keeps the canvas shown.
  const withdrawn = !fitViewRequested && !isCanvasReady
  useEffect(() => {
    if (!withdrawn) return
    for (const ticket of pendingRef.current) ticket.canceled = true
    pendingRef.current.clear()
  }, [withdrawn])
}
