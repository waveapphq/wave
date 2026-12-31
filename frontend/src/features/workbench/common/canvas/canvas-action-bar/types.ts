/**
 * Canvas Action Bar Types
 *
 * Shared type definitions for the canvas action bar component and its sub-components.
 */

import type { RuntimeOptions } from '@/features/workbench/stores/canvas-options-store'

export type WorkflowStatus = 'idle' | 'running' | 'paused' | 'passed' | 'failed' | 'stopped' | 'skipped'

export interface Environment {
  id: string
  name: string
}

export interface CanvasActionBarProps {
  /** Current workflow execution status */
  status?: WorkflowStatus
  /** Whether workflow has unsaved changes */
  isDirty?: boolean
  /** Whether undo is available */
  canUndo?: boolean
  /** Whether redo is available */
  canRedo?: boolean
  /** Whether to show the close button (hidden on draft pages) */
  showCloseButton?: boolean
  /** Whether to show the Test-lifecycle controls (Close, Save, Edit). False in
   *  the read-only library Function View, which has no parent Test. */
  showTestControls?: boolean
  /** Whether editing an existing test (Close always enabled to return to draft) */
  isEditingTest?: boolean
  /** Element type of the currently paused node; drives context-aware Skip Block disable. */
  pausedElementType?: string | null
  /** False when there is nothing to run: no Run, Debug or options button (VIEW-5). */
  showRunControls?: boolean
  /** When the canvas is drilled into a published Function show the
   *  read-only chrome (lock pill + Edit button + bracketing splitters). */
  showReadOnlyChrome?: boolean
  /** Session-ownership mirror lock: disables Save/Edit/Undo/Redo/Run/Debug. */
  editingLocked?: boolean
  /** Watcher-side mirrored run: with `editingLocked`, collapses the right side
   *  to the run's env readout + Focus Current. */
  mirroredRun?: { environmentName: string | null; hasCurrentBlock: boolean } | null
  /** Holder-side count of other viewers mirroring the draft (0 hides the pill). */
  watchersCount?: number
  /** Currently selected environment */
  selectedEnvironment?: string | null
  /** Available environments */
  availableEnvironments?: Environment[]
  /** Each new number opens the Environment window, for a chosen Environment that was deleted. */
  environmentRequest?: number
  /** Recently used environments */
  recentEnvironments?: Environment[]
  /** The Test's or Function's name under the Environment window's title; null for a Test never saved. */
  openEntityName?: string | null
  /** What the runs of the open canvas do, and what the settings start them with. */
  runtimeOptions?: RuntimeOptions
  runtimeDefaults?: RuntimeOptions
  /** Callbacks */
  onClose?: () => void
  onSave?: () => void
  onEdit?: () => void
  onUndo?: () => void
  onRedo?: () => void
  onEnvironmentChange?: (env: string | null) => void
  /** The Environment window opened: reads its list again. */
  onEnvironmentWindowOpened?: () => void | Promise<unknown>
  onRuntimeOptionsChange?: (changes: Partial<RuntimeOptions>) => void
  onRestoreRuntimeDefaults?: () => void
  onRun?: (scope: 'current' | 'all', environmentOverride?: string) => void
  onDebug?: (scope: 'current' | 'all', environmentOverride?: string) => void
  onPause?: () => void
  onStop?: (mode: 'immediate' | 'finalize') => void
  onContinue?: () => void
  onSkipBlock?: () => void
  onStepOver?: () => void
  onStepInto?: () => void
  onRepeatStep?: () => void
  onFocusCurrent?: () => void
}
