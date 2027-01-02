/** Run-state ring styling for workflow nodes, drawn outside the card (REQ-3.2.2.16, V-CANVAS-04, CANVAS-81). */

import type { ExecutionStatus } from '@/features/workbench/stores/execution-store'

/** Ring color for each execution status */
const EXECUTION_RING_COLOR_MAP: Record<ExecutionStatus, string> = {
  pending: 'border-[#A1A1AA] dark:border-[#3F3F46]',
  running: 'border-[#3B82F6] animate-execution-pulse',
  success: 'border-[#22C55E]',
  warning: 'border-[#F59E0B]',
  failed: 'border-[#EF4444]',
  skipped: 'border-[#71717A]',
  stopped: 'border-[#F59E0B]',
}

// Ring radius is the card's rounded-lg radius plus the ring width, so the curves meet.
const STATUS_RING = 'border-2 -inset-[2px] rounded-[calc(var(--radius-lg)+2px)]'
const PAUSED_RING = 'border-[3px] -inset-[3px] rounded-[calc(var(--radius-lg)+3px)] border-amber-500'
const MIRROR_RING = 'border -inset-px rounded-[calc(var(--radius-lg)+1px)] border-violet-500'
const RESULT_SKIP_COLOR = 'border-[#F59E0B]'

export interface RunRingState {
  executionStatus: ExecutionStatus | undefined
  resultSkipped: boolean
  isPaused: boolean
  isMirrorActive: boolean
}

/** The ring's width, place and color classes, or undefined when the Block shows no run state. */
export function getRunRingClass(state: RunRingState): string | undefined {
  if (state.isPaused) return PAUSED_RING
  if (state.isMirrorActive) return MIRROR_RING
  if (!state.executionStatus) return undefined
  // A result-skip shows the amber skip ring; a structural 'skipped' keeps the neutral gray.
  const color = state.resultSkipped ? RESULT_SKIP_COLOR : EXECUTION_RING_COLOR_MAP[state.executionStatus]
  return `${STATUS_RING} ${color}`
}
