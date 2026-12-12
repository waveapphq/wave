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
import { Separator } from '@/components/ui/separator'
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
  editingLocked = false,
  selectedEnvironment,
  onActionWithoutEnv,
  onRun,
  onDebug,
}: Readonly<
  Pick<
    ExecutionControlsProps,
    'editingLocked' | 'selectedEnvironment' | 'onActionWithoutEnv' | 'onRun' | 'onDebug'
  >
>): ReactNode {
  // DebugSplitButton only fires `onDebug(scope)` today - the env-override
  // branch is owned by the CanvasActionBar's env-selection dialog, which
  // invokes the outer `onDebug` prop directly. Opening that dialog here is
  // the only responsibility left when no environment is selected.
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

      <Separator orientation="vertical" className="mx-1 h-5" />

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
  onStop,
  onFocusCurrent,
}: Readonly<Pick<ExecutionControlsProps, 'onStop' | 'onFocusCurrent'>>): ReactNode {
  // No manual Pause while Running: a debug run pauses at a breakpoint or a debug
  // option (first block, errors). Stop + Focus Current are the only Running controls.
  return (
    <>
      <StopSplitButton onStop={onStop} />
      <FocusCurrentButton onFocusCurrent={onFocusCurrent} />
    </>
  )
}

function PausedControls({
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
          editingLocked={editingLocked}
          selectedEnvironment={selectedEnvironment}
          onActionWithoutEnv={onActionWithoutEnv}
          onRun={onRun}
          onDebug={onDebug}
        />
      )}

      {isRunning && (
        <RunningControls
          onStop={onStop}
          onFocusCurrent={onFocusCurrent}
        />
      )}

      {isPaused && (
        <PausedControls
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
