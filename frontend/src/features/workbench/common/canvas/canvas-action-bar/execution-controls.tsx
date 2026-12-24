/**
 * Execution Controls
 *
 * Right-side toolbar controls that change based on workflow status.
 */

import type { ReactNode, MouseEvent } from 'react'
import {
  Play,
  Square,
  StepForward,
  ArrowDownToLine,
  SkipForward,
  RefreshCcw,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SplitButton } from '@/components/shared/split-button'
import { DebugSplitButton } from './debug-split-button'
import { FocusCurrentButton } from './focus-current-button'
import { ConditionalTooltip, ICON_TOOLTIP_SIDE_OFFSET } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

export type StopMode = 'immediate' | 'finalize'

const SKIP_BLOCK_DISABLED_TOOLTIP =
  'Cannot skip branching block; step into a branch and skip a leaf inside'

const DIVERGING_ELEMENT_TYPES: ReadonlySet<string> = new Set([
  'if-else',
  'assert-split',
])

interface ExecutionControlsProps {
  /** The Runtime Options button: between Debug and Run, or right before Stop. */
  runtimeOptions?: ReactNode
  /** Session-ownership mirror lock: disables the idle Run/Debug launchers. */
  editingLocked?: boolean
  selectedEnvironment: string | null
  onActionWithoutEnv: (action: 'run' | 'debug') => void
  onRun?: (scope: 'current' | 'all', environmentOverride?: string) => void
  onDebug?: (scope: 'current' | 'all', environmentOverride?: string) => void
  onPause?: () => void
  onStop?: (mode: StopMode) => void
  onContinue?: () => void
  onSkipBlock?: () => void
  onStepOver?: () => void
  onStepInto?: () => void
  onRepeatStep?: () => void
  pausedElementType?: string | null
  onFocusCurrent?: () => void
  showIdleControls: boolean
  isRunning: boolean
  isPaused: boolean
  /** The paused buttons show icons alone when their labels do not fit (REQ-3.2.1.3). */
  iconOnly?: boolean
}

function IdleControls({
  runtimeOptions,
  editingLocked = false,
  selectedEnvironment,
  onActionWithoutEnv,
  onRun,
  onDebug,
}: Readonly<
  Pick<
    ExecutionControlsProps,
    'runtimeOptions' | 'editingLocked' | 'selectedEnvironment' | 'onActionWithoutEnv' | 'onRun' | 'onDebug'
  >
>): ReactNode {
  // With no Environment chosen, the CanvasActionBar's Environment window starts the debug run itself.
  const handleDebug = (scope: 'current' | 'all') => {
    if (selectedEnvironment) {
      onDebug?.(scope)
    } else {
      onActionWithoutEnv('debug')
    }
  }

  const handleRunPrimary = () => {
    if (selectedEnvironment) {
      onRun?.('current')
    } else {
      onActionWithoutEnv('run')
    }
  }

  return (
    <>
      <DebugSplitButton
        onDebug={handleDebug}
        selectedEnvironment={selectedEnvironment}
        showCurrentScope={true}
        disabled={editingLocked}
      />

      {runtimeOptions}

      <SplitButton
        label="Run"
        icon={<Play className="h-4 w-4" />}
        variant="default"
        onPrimaryClick={handleRunPrimary}
        disabled={editingLocked}
        caretDisabled={!selectedEnvironment}
        testIdPrefix="run"
        options={[
          { id: 'current', label: 'Run Scope', onClick: () => onRun?.('current') },
          { id: 'all', label: 'Run All', onClick: () => onRun?.('all') },
        ]}
      />
    </>
  )
}

function StopSplitButton({
  onStop,
  iconOnly = false,
}: Readonly<Pick<ExecutionControlsProps, 'onStop'> & { iconOnly?: boolean }>): ReactNode {
  return (
    <SplitButton
      iconOnly={iconOnly}
      label="Stop"
      icon={<Square className="h-4 w-4" />}
      variant="destructive"
      onPrimaryClick={() => onStop?.('immediate')}
      testIdPrefix="action-stop"
      options={[
        {
          id: 'immediate',
          label: 'Immediate Stop',
          onClick: () => onStop?.('immediate'),
        },
        {
          id: 'finalize',
          label: 'Stop with Finalization',
          onClick: () => onStop?.('finalize'),
        },
      ]}
    />
  )
}

function RunningControls({
  runtimeOptions,
  onStop,
  onFocusCurrent,
}: Readonly<Pick<ExecutionControlsProps, 'runtimeOptions' | 'onStop' | 'onFocusCurrent'>>): ReactNode {
  // No manual Pause while Running: a run pauses at a breakpoint or by an option.
  return (
    <>
      {runtimeOptions}
      <StopSplitButton onStop={onStop} />
      <FocusCurrentButton onFocusCurrent={onFocusCurrent} />
    </>
  )
}

function PausedControls({
  runtimeOptions,
  onStepOver,
  onStepInto,
  onRepeatStep,
  onContinue,
  onSkipBlock,
  pausedElementType,
  onStop,
  onFocusCurrent,
  iconOnly = false,
}: Readonly<
  Pick<
    ExecutionControlsProps,
    | 'runtimeOptions'
    | 'iconOnly'
    | 'onStepOver'
    | 'onStepInto'
    | 'onRepeatStep'
    | 'onContinue'
    | 'onSkipBlock'
    | 'pausedElementType'
    | 'onStop'
    | 'onFocusCurrent'
  >
>): ReactNode {
  // Skip Block is disabled for diverging parents (if-else, assert-split,
  // switch): there is no single fall-through path past the sub-graph, so
  // the user must step into a branch and skip a leaf instead. We use
  // aria-disabled (not the HTML disabled attribute) so the button stays
  // focusable for screen readers and keyboard users.
  const skipDisabled =
    pausedElementType !== null &&
    pausedElementType !== undefined &&
    DIVERGING_ELEMENT_TYPES.has(pausedElementType)

  const handleSkipClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (skipDisabled) {
      event.preventDefault()
      return
    }
    onSkipBlock?.()
  }

  return (
    <>
      <PausedButton
        testId="action-step-over-button"
        icon={<StepForward className="h-4 w-4" />}
        label="Step Over"
        iconOnly={iconOnly}
        onClick={() => onStepOver?.()}
      />
      <PausedButton
        testId="action-step-into-button"
        icon={<ArrowDownToLine className="h-4 w-4" />}
        label="Step Into"
        iconOnly={iconOnly}
        onClick={() => onStepInto?.()}
      />
      <PausedButton
        testId="action-repeat-step-button"
        icon={<RefreshCcw className="h-4 w-4" />}
        label="Repeat Step"
        iconOnly={iconOnly}
        hint="Re-run the currently paused block without advancing"
        onClick={() => onRepeatStep?.()}
      />
      <PausedButton
        testId="action-continue-button"
        icon={<Play className="h-4 w-4" />}
        label="Continue"
        iconOnly={iconOnly}
        onClick={() => onContinue?.()}
      />
      <PausedButton
        testId="action-skip-block-button"
        icon={<SkipForward className="h-4 w-4" />}
        label="Skip Block"
        iconOnly={iconOnly}
        disabledReason={skipDisabled ? SKIP_BLOCK_DISABLED_TOOLTIP : undefined}
        onClick={handleSkipClick}
      />
      {runtimeOptions}
      <StopSplitButton onStop={onStop} iconOnly={iconOnly} />
      <FocusCurrentButton onFocusCurrent={onFocusCurrent} iconOnly={iconOnly} />
    </>
  )
}

interface PausedButtonProps {
  testId: string
  icon: ReactNode
  label: string
  iconOnly: boolean
  onClick: (event: MouseEvent<HTMLButtonElement>) => void
  /** Tooltip of the labeled button. */
  hint?: string
  /** Why the button does nothing; it stays focusable (aria-disabled) and shows this. */
  disabledReason?: string
}

/** An icon-only button keeps its label in the tooltip, above a disabled reason (REQ-3.2.1.3). */
function pausedTooltip(label: string, iconOnly: boolean, hint?: string, disabledReason?: string): ReactNode {
  if (!iconOnly) return disabledReason ?? hint
  if (disabledReason === undefined) return label
  return (
    <>
      <span className="block font-medium">{label}</span>
      <span className="block">{disabledReason}</span>
    </>
  )
}

function PausedButton({
  testId,
  icon,
  label,
  iconOnly,
  onClick,
  hint,
  disabledReason,
}: Readonly<PausedButtonProps>): ReactNode {
  const disabled = disabledReason !== undefined
  return (
    <ConditionalTooltip
      content={pausedTooltip(label, iconOnly, hint, disabledReason)}
      disabled={disabled}
      wide={!iconOnly || disabled}
      side={iconOnly ? 'bottom' : 'top'}
      sideOffset={iconOnly ? ICON_TOOLTIP_SIDE_OFFSET : undefined}
    >
      <Button
        data-testid={testId}
        variant="outline"
        size="sm"
        onClick={onClick}
        aria-disabled={disabled || undefined}
        aria-label={iconOnly ? label : undefined}
        className={cn(
          'h-8 gap-1.5',
          iconOnly && 'w-8 p-0',
          disabled && 'cursor-not-allowed opacity-50 hover:bg-transparent',
        )}
      >
        {icon}
        {!iconOnly && <span className="text-sm">{label}</span>}
      </Button>
    </ConditionalTooltip>
  )
}

export function ExecutionControls({
  runtimeOptions,
  editingLocked = false,
  selectedEnvironment,
  onActionWithoutEnv,
  onRun,
  onDebug,
  onStop,
  onContinue,
  onSkipBlock,
  onStepOver,
  onStepInto,
  onRepeatStep,
  pausedElementType,
  onFocusCurrent,
  showIdleControls,
  isRunning,
  isPaused,
  iconOnly = false,
}: Readonly<ExecutionControlsProps>): ReactNode {
  return (
    <>
      {showIdleControls && (
        <IdleControls
          runtimeOptions={runtimeOptions}
          editingLocked={editingLocked}
          selectedEnvironment={selectedEnvironment}
          onActionWithoutEnv={onActionWithoutEnv}
          onRun={onRun}
          onDebug={onDebug}
        />
      )}

      {isRunning && (
        <RunningControls
          runtimeOptions={runtimeOptions}
          onStop={onStop}
          onFocusCurrent={onFocusCurrent}
        />
      )}

      {isPaused && (
        <PausedControls
          runtimeOptions={runtimeOptions}
          onStepOver={onStepOver}
          onStepInto={onStepInto}
          onRepeatStep={onRepeatStep}
          onContinue={onContinue}
          onSkipBlock={onSkipBlock}
          pausedElementType={pausedElementType}
          onStop={onStop}
          onFocusCurrent={onFocusCurrent}
          iconOnly={iconOnly}
        />
      )}
    </>
  )
}
