/** The Block card WAVE draws under the pointer while a palette item is dragged (REQ-3.1.1.1). */

import { useEffect, type DragEvent } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, ChevronDown, ChevronRight, MoreVertical, Settings } from 'lucide-react'
import { create } from 'zustand'
import { cn } from '@/lib/utils'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { walkActiveSubtree } from '@/features/functions/canvas/inner-workflow'
import {
  buildLocalFunctionNode,
  buildPaletteNode,
  type NewNode,
} from '@/features/workbench/common/canvas/workflow-canvas/node-builders'
import { computeFreshNodeWidth } from '@/features/workbench/common/canvas/workflow-node/node-width'
import { getColorClass, getIcon, getIconName } from '@/features/workbench/common/canvas/workflow-node/icon-registry'
import { NodeIconRow } from '@/features/workbench/common/canvas/workflow-node/node-content'
import { FunctionLifecycleBadge } from '@/features/functions/components/lifecycle-badge'
import { computeNodeIssues } from '@/features/workbench/lib/validation/compute-node-issues'
import {
  BLOCK_BODY_CLASSES,
  BLOCK_STATUS_BAR_CLASSES,
} from '@/features/workbench/common/canvas/workflow-node/node'

/** What a palette drag carries to the canvas drop. */
export type PaletteDragPayload =
  | { id: string; name: string; type: 'plugin' | 'control'; source: 'palette' }
  | { type: 'function-new-local' }

/** A new Local Function's palette drag payload. */
export const NEW_FUNCTION_DRAG_PAYLOAD: PaletteDragPayload = { type: 'function-new-local' }

interface PaletteDrag {
  node: NewNode
  /** The landed Block shows the red alert, as its own validation finds it. */
  hasIssue: boolean
  x: number
  y: number
}

const usePaletteDragStore = create<{ drag: PaletteDrag | null }>(() => ({ drag: null }))

// Per the Drag Visual Feedback design: half opacity and a 1.02 scale.
const PREVIEW_SCALE = 1.02
const TRANSPARENT_PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

// Built at load: setDragImage ignores an image still decoding and the browser draws its own (REQ-3.1.1.1).
const hiddenDragImage: HTMLImageElement = Object.assign(new Image(), { src: TRANSPARENT_PIXEL })

/** A blank drag image, so the browser draws nothing of its own under the pointer. */
function blankDragImage(): HTMLImageElement {
  return hiddenDragImage
}

/** The node the drop will build, for the preview to draw. */
function previewNode(payload: PaletteDragPayload): NewNode {
  const state = useWorkflowStore.getState()
  const { nodes } = walkActiveSubtree(state.nodes, state.edges, [], state.drillPath)
  const origin = { x: 0, y: 0 }
  if (payload.type === 'function-new-local') return buildLocalFunctionNode('palette-drag-preview', origin, nodes)
  return buildPaletteNode('palette-drag-preview', origin, payload, nodes)
}

/** Whether the Block lands with the red misconfiguration alert; a warning never paints it. */
function previewHasIssue(node: NewNode): boolean {
  const variables = useWorkflowStore.getState().variables.map((v) => ({ name: v.name, type: v.type }))
  const issues = computeNodeIssues([node], variables).get(node.id) ?? []
  return issues.some((issue) => issue.severity !== 'warning')
}

function endPaletteDrag(): void {
  usePaletteDragStore.setState({ drag: null })
}

/** Start a palette drag: the payload the canvas drop reads, no browser drag image, and WAVE's preview. */
export function startPaletteDrag(event: DragEvent<HTMLElement>, payload: PaletteDragPayload): void {
  const { dataTransfer } = event
  if (dataTransfer) {
    dataTransfer.effectAllowed = 'move'
    dataTransfer.setData('application/wave-block', JSON.stringify(payload))
    dataTransfer.setDragImage(blankDragImage(), 0, 0)
  }
  // A source that leaves the page mid-drag still gets its own dragend.
  event.currentTarget.addEventListener('dragend', endPaletteDrag, { once: true })
  const node = previewNode(payload)
  usePaletteDragStore.setState({ drag: { node, hasIssue: previewHasIssue(node), x: event.clientX, y: event.clientY } })
}

/** PaletteDragPreview: keeps its center at the pointer during a palette drag; decorative only. */
export function PaletteDragPreview() {
  const drag = usePaletteDragStore((state) => state.drag)
  const zoom = useWorkflowStore((state) => state.viewport.zoom)
  const dragging = drag !== null

  useEffect(() => {
    if (!dragging) return
    const follow = (event: globalThis.DragEvent) => {
      // dragover repeats while the pointer rests; an unchanged state skips the re-render.
      usePaletteDragStore.setState((state) => {
        const current = state.drag
        if (!current || (current.x === event.clientX && current.y === event.clientY)) return state
        return { drag: { ...current, x: event.clientX, y: event.clientY } }
      })
    }
    globalThis.addEventListener('dragover', follow, true)
    globalThis.addEventListener('drop', endPaletteDrag, true)
    globalThis.addEventListener('dragend', endPaletteDrag, true)
    return () => {
      globalThis.removeEventListener('dragover', follow, true)
      globalThis.removeEventListener('drop', endPaletteDrag, true)
      globalThis.removeEventListener('dragend', endPaletteDrag, true)
    }
  }, [dragging])

  if (!drag) return null
  const { node } = drag
  const elementType = node.data.elementType
  const Icon = getIcon(elementType)
  const isBlock = node.type === 'workflowNode'
  return createPortal(
    <div
      data-testid="palette-drag-preview"
      aria-hidden="true"
      className="pointer-events-none fixed left-0 top-0 z-[200] rounded-lg shadow-sm opacity-50"
      style={{
        width: `${node.width ?? computeFreshNodeWidth(node)}px`,
        transform: `translate(${drag.x}px, ${drag.y}px) translate(-50%, -50%) scale(${zoom * PREVIEW_SCALE})`,
      }}
    >
      <div className={cn('w-full', BLOCK_BODY_CLASSES)}>
        {isBlock && <PreviewHandle side="top" />}
        {/* Dropped with no edge, the Block lands unreached from Start, so muted like the landed card. */}
        <NodeIconRow
          Icon={Icon}
          iconName={getIconName(elementType)}
          iconColorClass={getColorClass(elementType)}
          typeLabel={node.data.label}
          isMuted={isBlock}
          hasBreakpoint={false}
        />
      </div>
      <div className={cn('h-7', BLOCK_STATUS_BAR_CLASSES)}>
        {isBlock && <PreviewStatusBar node={node} hasIssue={drag.hasIssue} />}
      </div>
      {isBlock && elementType !== 'halt' && <PreviewHandle side="bottom" />}
    </div>,
    document.body,
  )
}

const PREVIEW_HANDLE_SIDE_CLASSES = {
  top: 'top-0 -translate-y-1/2',
  bottom: 'bottom-0 translate-y-1/2',
} as const

/** PreviewHandle: the drawn look of the card's top input or bottom output handle; it connects nothing. */
function PreviewHandle({ side }: Readonly<{ side: keyof typeof PREVIEW_HANDLE_SIDE_CLASSES }>) {
  return (
    <span
      className={cn(
        'absolute left-1/2 -translate-x-1/2 flex items-center justify-center w-4 h-2 rounded-full bg-zinc-600',
        PREVIEW_HANDLE_SIDE_CLASSES[side],
      )}
    >
      {side === 'bottom' && <ChevronDown className="w-2 h-2 text-background" strokeWidth={3} />}
    </span>
  )
}

const PREVIEW_ICON_SLOT_CLASSES = 'inline-flex items-center justify-center h-5 w-5'

/** PreviewStatusBar: the landed card's status bar as drawn, the alert at the left and the settings and more icons at the right. */
function PreviewStatusBar({ node, hasIssue }: Readonly<{ node: NewNode; hasIssue: boolean }>) {
  const { functionLifecycle, nodeType } = node.data
  return (
    <div className="flex items-center justify-between gap-2 px-2 h-7">
      <div className="flex items-center gap-1 min-w-0">
        {hasIssue && (
          <span className="inline-flex h-4 w-4 items-center justify-center">
            <AlertTriangle className="h-3.5 w-3.5 text-destructive" strokeWidth={2.5} />
          </span>
        )}
        {nodeType === 'function' && functionLifecycle && (
          <FunctionLifecycleBadge lifecycle={functionLifecycle} size="sm" testId="palette-drag-preview-lifecycle" />
        )}
      </div>
      <div className="flex items-center gap-0.5">
        <span className={PREVIEW_ICON_SLOT_CLASSES}>
          <Settings className="h-3 w-3" />
        </span>
        <span className={PREVIEW_ICON_SLOT_CLASSES}>
          <MoreVertical className="h-3 w-3" />
        </span>
        {nodeType === 'function' && (
          <span className={PREVIEW_ICON_SLOT_CLASSES}>
            <ChevronRight className="h-3 w-3" />
          </span>
        )}
      </div>
    </div>
  )
}
