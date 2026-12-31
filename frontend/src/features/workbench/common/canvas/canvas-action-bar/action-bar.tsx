/** The canvas toolbar, one 48px row; the paused buttons go icon-only when their labels do not fit. */

import { useRef, useState, type ReactNode } from 'react'
import { X, Save, Pencil, Undo2, Redo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { RunDialog, type RunDialogAction } from '@/components/shared/dialogs/run-dialog'
import type { CanvasActionBarProps, Environment } from './types'
import { EnvironmentSelector } from './environment-selector'
import { EnvReadout } from './env-readout'
import { FocusCurrentButton } from './focus-current-button'
import { RuntimeOptionsPopover } from './runtime-options-popover'
import { ExecutionControls } from './execution-controls'
import { DrilledSharedChrome } from '../chrome/drilled-shared-chrome'
import { WatchersIndicator } from '../chrome/watchers-indicator'
import { ConditionalTooltip } from '@/components/ui/tooltip'
import type { RuntimeOptions } from '@/features/workbench/stores/canvas-options-store'
import { useOverflow } from '@/hooks/use-overflow'

// Default empty environments - environments should be fetched from backend
const DEFAULT_ENVIRONMENTS: Environment[] = []
const DEFAULT_RECENT: Environment[] = []
const noRead = () => {}
const NO_OPTIONS: RuntimeOptions = {
  logLevel: 'INFO',
  resetStateOnRun: false,
  pauseOnErrors: false,
  pauseOnFirstBlock: false,
}

/** A left-side button that shows its icon alone while a run goes, its name then in the tooltip. */
function LabeledButton({
  testId,
  icon,
  label,
  iconOnly,
  onClick,
  disabled,
}: Readonly<{
  testId: string
  icon: ReactNode
  label: string
  iconOnly: boolean
  onClick?: () => void
  disabled: boolean
}>): ReactNode {
  return (
    <ConditionalTooltip content={iconOnly ? label : undefined} side="bottom" disabled={disabled}>
      <Button
        data-testid={testId}
        variant="ghost"
        size={iconOnly ? 'icon-sm' : 'sm'}
        onClick={onClick}
        disabled={disabled}
        className={iconOnly ? undefined : 'h-8 gap-1.5 px-2'}
      >
        {icon}
        <span className={iconOnly ? 'sr-only' : 'text-sm'}>{label}</span>
      </Button>
    </ConditionalTooltip>
  )
}

export function CanvasActionBar({
  status = 'idle',
  isDirty = false,
  canUndo = false,
  canRedo = false,
  showCloseButton = true,
  showTestControls = true,
  isEditingTest = false,
  selectedEnvironment = null,
  availableEnvironments = DEFAULT_ENVIRONMENTS,
  recentEnvironments = DEFAULT_RECENT,
  openEntityName = null,
  runtimeOptions = NO_OPTIONS,
  runtimeDefaults = NO_OPTIONS,
  onClose,
  onSave,
  onEdit,
  onUndo,
  onRedo,
  onEnvironmentChange,
  onEnvironmentWindowOpened = noRead,
  environmentRequest = 0,
  onRuntimeOptionsChange,
  onRestoreRuntimeDefaults,
  onRun,
  onDebug,
  onPause,
  onStop,
  onContinue,
  onSkipBlock,
  onStepOver,
  onStepInto,
  onRepeatStep,
  pausedElementType = null,
  onFocusCurrent,
  showRunControls = true,
  showReadOnlyChrome = false,
  editingLocked = false,
  mirroredRun = null,
  watchersCount = 0,
}: Readonly<CanvasActionBarProps>): ReactNode {
  const [envWindow, setEnvWindow] = useState<RunDialogAction | null>(null)
  // The Environment picked in a window that starts a run; the starting button makes it the chosen one.
  const [pickedId, setPickedEnv] = useState<string | null>(null)
  // A pick that left the list is none.
  const pickedEnv = availableEnvironments.some((env) => env.id === pickedId) ? pickedId : null
  const [answeredRequest, setAnsweredRequest] = useState(environmentRequest)
  if (answeredRequest !== environmentRequest) {
    setAnsweredRequest(environmentRequest)
    setEnvWindow('select')
  }

  const isRunning = status === 'running'
  const isPaused = status === 'paused'
  const isTerminal = status === 'stopped' || status === 'passed' || status === 'failed' || status === 'skipped'
  const isExecuting = isRunning || isPaused
  // Show idle controls when idle or in a terminal state (stopped/passed/failed)
  const showIdleControls = status === 'idle' || isTerminal

  // REQ-3.2.1.3: paused buttons go icon-only when their labels do not fit one row.
  const toolbarRef = useRef<HTMLDivElement | null>(null)
  const toolbarOverflows = useOverflow(
    toolbarRef,
    `${status}|${watchersCount}|${editingLocked}|${showTestControls}|${showCloseButton}`,
    { keepNaturalWidth: true },
  )
  const pausedIconOnly = isPaused && toolbarOverflows

  // Get display name for selected environment
  const selectedEnvName = selectedEnvironment
    ? availableEnvironments.find((e) => e.id === selectedEnvironment)?.name ?? selectedEnvironment
    : null

  const closeEnvWindow = () => setEnvWindow(null)

  const openEnvWindow = (action: RunDialogAction) => {
    setPickedEnv(null)
    setEnvWindow(action)
  }

  const handleEnvironmentPick = (environment: string) => {
    if (envWindow !== 'select') {
      setPickedEnv(environment)
      return
    }
    onEnvironmentChange?.(environment)
    closeEnvWindow()
  }

  const handleStartWithPick = () => {
    // The start is disabled until a row is picked.
    const environment = pickedEnv as string
    onEnvironmentChange?.(environment)
    // The pick goes along: the chosen Environment's state updates after this call.
    if (envWindow === 'debug') onDebug?.('current', environment)
    else onRun?.('current', environment)
    closeEnvWindow()
  }

  return (
    <>
      <RunDialog
        open={envWindow !== null}
        onOpenChange={closeEnvWindow}
        onOpened={onEnvironmentWindowOpened}
        action={envWindow ?? undefined}
        entityType="test"
        entityName={openEntityName ?? ''}
        environments={availableEnvironments}
        recentEnvironments={recentEnvironments}
        selectedEnvironmentId={envWindow === 'select' ? selectedEnvironment : pickedEnv}
        onEnvironmentSelect={handleEnvironmentPick}
        onRun={handleStartWithPick}
        onCancel={closeEnvWindow}
      />
    <div
      ref={toolbarRef}
      data-testid="canvas-toolbar"
      className="flex min-h-12 shrink-0 items-center justify-between gap-2 whitespace-nowrap border-b border-default bg-background px-4 py-1.5"
    >
      {/* Left group: Close (common to Tests + the Function View - closes the
          workflow back to a draft), then the Test-only Save/Edit (hidden in the
          read-only library Function View), then Undo/Redo. */}
      <div data-testid="toolbar-left-group" className="flex items-center gap-2">
        {showCloseButton && (
          <>
            <Button
              data-testid="toolbar-close-button"
              variant="ghost"
              size="sm"
              onClick={onClose}
              // Enabled in the View (showTestControls=false) so the user can
              // always close the open workflow back to a draft.
              disabled={isExecuting || (!isEditingTest && !isDirty && showTestControls)}
              className="h-8 w-8 p-0"
            >
              <X className="h-4 w-4" />
              <span className="sr-only">Close</span>
            </Button>

            <Separator orientation="vertical" className="mx-1 h-5" />
          </>
        )}

        {showTestControls && (
          <>
            <LabeledButton
              testId="toolbar-save-button"
              icon={<Save className="h-4 w-4" />}
              label="Save"
              iconOnly={isExecuting}
              onClick={onSave}
              disabled={!isDirty || isExecuting || editingLocked}
            />

            <LabeledButton
              testId="toolbar-edit-button"
              icon={<Pencil className="h-4 w-4" />}
              label="Edit"
              iconOnly={isExecuting}
              onClick={onEdit}
              disabled={!isEditingTest || isExecuting || editingLocked}
            />

            <Separator orientation="vertical" className="mx-1 h-5" />
          </>
        )}

        {/* canUndo/canRedo are execution-aware store guards; no local
            isExecuting OR so keyboard and toolbar cannot diverge. */}
        <Button
          data-testid="toolbar-undo-button"
          variant="ghost"
          size="icon-sm"
          onClick={onUndo}
          disabled={!canUndo || editingLocked}
        >
          <Undo2 className="h-4 w-4" />
          <span className="sr-only">Undo</span>
        </Button>

        <Button
          data-testid="toolbar-redo-button"
          variant="ghost"
          size="icon-sm"
          onClick={onRedo}
          disabled={!canRedo || editingLocked}
        >
          <Redo2 className="h-4 w-4" />
          <span className="sr-only">Redo</span>
        </Button>
      </div>

      {/* Right group: varies by state. A locked watcher mirroring a run holds
          no run control: the run's env readout + Focus Current only. */}
      <div data-testid="toolbar-right-group" className="flex items-center justify-end gap-2">
        <WatchersIndicator count={watchersCount} />
        {editingLocked && mirroredRun ? (
          <>
            <EnvReadout environmentName={mirroredRun.environmentName} />
            <FocusCurrentButton
              onFocusCurrent={onFocusCurrent}
              disabled={!mirroredRun.hasCurrentBlock}
            />
          </>
        ) : (
          <>
            {showIdleControls && (
              <>
                {/* Environment Selector */}
                <EnvironmentSelector
                  selectedEnvName={selectedEnvName}
                  onOpen={() => openEnvWindow('select')}
                  disabled={editingLocked}
                />

                {/* Read-only chrome while drilled into a Shared instance. */}
                {showReadOnlyChrome && <DrilledSharedChrome />}

                {showRunControls && <Separator orientation="vertical" className="mx-1 h-5" />}
              </>
            )}

            <ExecutionControls
              runtimeOptions={
                <RuntimeOptionsPopover
                  options={runtimeOptions}
                  defaults={runtimeDefaults}
                  onOptionsChange={onRuntimeOptionsChange}
                  onRestoreDefaults={onRestoreRuntimeDefaults}
                  disabled={editingLocked}
                />
              }
              editingLocked={editingLocked}
              selectedEnvironment={selectedEnvironment}
              onActionWithoutEnv={openEnvWindow}
              onRun={onRun}
              onDebug={onDebug}
              onPause={onPause}
              onStop={onStop}
              onContinue={onContinue}
              onSkipBlock={onSkipBlock}
              onStepOver={onStepOver}
              onStepInto={onStepInto}
              onRepeatStep={onRepeatStep}
              pausedElementType={pausedElementType}
              onFocusCurrent={onFocusCurrent}
              showIdleControls={showIdleControls && showRunControls}
              isRunning={isRunning}
              isPaused={isPaused}
              iconOnly={pausedIconOnly}
            />
          </>
        )}
      </div>
    </div>
    </>
  )
}
