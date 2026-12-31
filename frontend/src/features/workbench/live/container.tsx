/**
 * Workbench Container - Visual Workflow Builder Canvas
 *
 * This is the main canvas page for building and editing workflows.
 * Extracted to its own file for code-splitting (reduces main bundle size).
 *
 * State and logic are organized into extracted hooks:
 * - useCanvasState: environment selection and recent environments
 * - useVariableManagement: variable CRUD, output binding analysis, runtime overlay
 * - useTestLifecycle: load test, session recovery, draft persistence
 * - useTestSave: save/close/switch test handlers
 * - useTestRun: run/stop, validation, fix-all
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CanvasLoadingOverlay } from '@/features/workbench/common/canvas/chrome/canvas-loading-overlay'
import { WorkflowCanvas } from '@/features/workbench/common/canvas/workflow-canvas/canvas'
import { AdHocActionsProvider } from '@/features/workbench/common/canvas/adhoc-actions-context'
import { WorkbenchShell } from '@/features/workbench/common/shell'
import { MirrorBanner } from '@/features/workbench/common/canvas/chrome/mirror-banner'
import { TakeOverWaitingDialog } from '@/features/workbench/common/canvas/chrome/take-over-waiting-dialog'
import { TakeOverApprovalDialog } from '@/features/workbench/common/canvas/chrome/take-over-approval-dialog'
import { TakeOverResultDialog } from '@/features/workbench/common/canvas/chrome/take-over-result-dialog'
import { useSessionOwnership } from '@/features/workbench/hooks/use-session-ownership'
import type { MirroredRun } from '@/features/workbench/api/ownership'
import { StopConfirmationDialog } from '@/components/shared/dialogs/stop-confirmation-dialog'
import { useWorkbenchRun } from '@/features/workbench/hooks/use-workbench-run/hook'
import { useSessionArtifacts } from '@/features/workbench/hooks/use-session-artifacts'
import { useDebugDrillSync } from '@/features/workbench/hooks/use-debug-drill-sync'
import { WorkbenchRunSharedContext } from '@/features/workbench/hooks/use-workbench-run/shared-context'
import { workbenchApi } from '@/features/workbench/api/workbench'
import { closeCanvas, leaveIdleCanvas } from '@/features/workbench/lib/clear-session'
import { useToast } from '@/components/ui/toast'
import { toFailureDetail } from '@/lib/failure-detail'
import { useEnvironments } from '@/hooks/use-environments'
import { isMissingFunctionView, useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { useFunctionScope } from '@/features/functions/canvas/use-function-scope'
import { useFunctionView } from '@/features/functions/canvas/use-function-view'
import { deriveSwitchEntity } from '@/features/workbench/common/canvas/dialogs/switch-entity'
import {
  useReadOnlyCanvas,
  useIsDrilledIntoShared,
} from '@/features/workbench/common/canvas/use-readonly-canvas'
import { derivePausedElementType } from '@/features/workbench/lib/paused-element-type'
import { useCanvasState } from '@/hooks/use-canvas-state'
import { useVariableManagement } from './use-variable-management'
import { useRunConflictGuard } from './use-run-conflict-guard'
import { CurrentEditRunConflictDialog } from '@/features/workbench/common/variables/variable-inspect-modal/current-edit-run-conflict-dialog'
import { useTestLifecycle } from './use-test-lifecycle'
import type { LoadTestOptions } from './use-load-test'
import { useFollowRun, useIsFilledIn, useWorkbenchAddress } from './use-workbench-address'
import { dismissDeletedTest } from './deleted-test-dismiss'
import { useDeletedTestStore } from '@/features/workbench/stores/deleted-test-store'
import { useTestSave } from './use-test-save'
import { useTestClose } from './use-test-close'
import { useRunWindows } from './use-run-windows'
import { pushRuntimeOptions } from '@/features/workbench/lib/live-options'
import {
  readRuntimeOptions,
  useCanvasOptionsStore,
  useRuntimeOptions,
  type ResetChoices,
  type RuntimeOptions,
} from '@/features/workbench/stores/canvas-options-store'
import { useTestRun } from './use-test-run'
import { useValidation } from './use-validation'
import { useKeyboardShortcuts } from './use-keyboard-shortcuts'
import { useFunctionContracts } from './function-versions'
import { useSaveShortcut } from '@/features/workbench/hooks/use-save-shortcut'
import { useFocusCurrent } from '@/features/workbench/hooks/use-focus-current'
import { useFollowChanges } from '@/features/workbench/hooks/use-follow-changes'
import { useRunMirror } from '@/features/workbench/hooks/use-run-mirror'
import { useMirrorVariablePulse } from '@/features/workbench/hooks/use-mirror-variable-pulse'
import { useUndoRedoToasts } from '@/features/workbench/hooks/use-undo-redo-toasts'
import { resolveFocusTarget } from '@/features/workbench/lib/focus-target'
import { WorkbenchDialogs } from './workbench-dialogs'
import { SessionArtifactsSheet } from './session-artifacts-sheet'
import { useTestDataActivity } from '@/features/workbench/common/testdata/use-testdata-activity'
import { TestDataSheet } from './testdata-sheet'
import { refocusSheet } from '@/components/shared/draggable-sheet'
import { LiveActionBar } from './action-bar'
import { LiveBreadcrumbBar } from './breadcrumb-bar'
import { LivePalette } from './palette'
import { LiveConsole } from './console'
import { useShownBlocks } from '@/features/workbench/stores/execution-store'
import { useLogStore } from '@/features/workbench/stores/log-store'
import { deletedLine, GonePicksDialog } from '@/components/shared/dialogs/no-longer-available-dialog'
import { LiveVariableManager } from './variable-manager'
import { alreadyReported } from '@/lib/already-reported'

// Holder-side mirror stream: minimum gap between draft snapshots.
const DRAFT_PUSH_MS = 300

// Leading-edge throttle with one trailing push per quiet window.
function createDraftThrottle(push: () => void): { schedule: () => void; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null
  let trailing = false
  const schedule = () => {
    if (timer) {
      trailing = true
      return
    }
    push()
    timer = setTimeout(() => {
      timer = null
      if (trailing) {
        trailing = false
        schedule()
      }
    }, DRAFT_PUSH_MS)
  }
  const cancel = () => {
    if (timer) clearTimeout(timer)
  }
  return { schedule, cancel }
}

// Holder side: stream throttled whole-graph snapshots to every mirror.
function useHolderDraftStream(
  isStreaming: boolean,
  pushDraft: (snapshot: {
    nodes: ReturnType<typeof useWorkflowStore.getState>['nodes']
    edges: ReturnType<typeof useWorkflowStore.getState>['edges']
    variables: ReturnType<typeof useWorkflowStore.getState>['variables']
    test_id: string | null
    test_name: string | null
    dirty: boolean
  }) => void,
): void {
  useEffect(() => {
    if (!isStreaming) return
    const { schedule, cancel } = createDraftThrottle(() => {
      const state = useWorkflowStore.getState()
      pushDraft({
        nodes: state.nodes,
        edges: state.edges,
        variables: state.variables,
        test_id: state.editingTestId,
        test_name: state.editingTestName,
        dirty: state.isDirty,
      })
    })
    schedule()
    const unsubs = [
      useWorkflowStore.subscribe((state) => state.nodes, schedule),
      useWorkflowStore.subscribe((state) => state.edges, schedule),
      useWorkflowStore.subscribe((state) => state.variables, schedule),
      useWorkflowStore.subscribe((state) => state.isDirty, schedule),
      useWorkflowStore.subscribe((state) => state.editingTestId, schedule),
      useWorkflowStore.subscribe((state) => state.editingTestName, schedule),
    ]
    return () => {
      for (const unsub of unsubs) unsub()
      cancel()
    }
  }, [isStreaming, pushDraft])
}

// A watcher that navigates itself (open/close/new) becomes a free read-only
// browser: the mirror stops moving its view until it rejoins from the banner.
function useBrowseAwayOnNavigation(searchParams: URLSearchParams, browseAway: () => void): void {
  const filledIn = useIsFilledIn()
  useEffect(() => {
    if (filledIn) return
    const explicit =
      searchParams.get('editTest') ||
      searchParams.get('viewFunction') ||
      searchParams.get('newTest')
    if (explicit) {
      browseAway()
    }
  }, [searchParams, filledIn, browseAway])
}

// The slot came back from a write-only borrow (assistant create/amend):
// re-converge the open test on storage. Transition-gated for StrictMode.
function useInheritRefresh(
  inheritRefreshTick: number,
  loadTest: (testId: string, options?: LoadTestOptions) => Promise<void>,
): void {
  const prevTickRef = useRef(inheritRefreshTick)
  useEffect(() => {
    if (prevTickRef.current === inheritRefreshTick) return
    prevTickRef.current = inheritRefreshTick
    const openTestId = useWorkflowStore.getState().editingTestId
    if (openTestId) {
      loadTest(openTestId, { silentNotFound: true }).catch(alreadyReported)
    }
  }, [inheritRefreshTick, loadTest])
}

// The Environment of a run taken over or watched stays chosen (REQ-5.2.1.28).
function useKeepRunEnvironment({
  run,
  isHolder,
  isWatching,
  browsingAway,
  readEnvironments,
  select,
  recordRecent,
}: {
  run: MirroredRun | null
  isHolder: boolean
  isWatching: boolean
  browsingAway: boolean
  readEnvironments: () => Promise<readonly { id: string }[]>
  select: (envId: string) => void
  recordRecent: (envId: string) => void
}): void {
  const watchedRef = useRef<{ run: MirroredRun; kept: boolean } | null>(null)
  // Picked on the render after the read, so the pick sees the list the read brought.
  const [confirmedEnvId, setConfirmedEnvId] = useState<string | null>(null)
  useEffect(() => {
    const keep = ({ environmentId }: MirroredRun) => {
      if (environmentId === null) return
      readEnvironments()
        .then((latest) => {
          if (latest.some((env) => env.id === environmentId)) setConfirmedEnvId(environmentId)
        })
        // A failed read keeps the picker as it was.
        .catch(() => undefined)
    }
    const watched = watchedRef.current
    if (run === null) {
      watchedRef.current = null
      if (watched !== null && !watched.kept && !browsingAway && watched.run.startedBy === 'assistant') keep(watched.run)
      return
    }
    if (isWatching) {
      if (watched?.run.sessionId !== run.sessionId) watchedRef.current = { run, kept: false }
      return
    }
    if (isHolder && watched !== null && !watched.kept) {
      watched.kept = true
      keep(run)
    }
  }, [run, isHolder, isWatching, browsingAway, readEnvironments])
  useEffect(() => {
    if (confirmedEnvId === null) return
    setConfirmedEnvId(null)
    select(confirmedEnvId)
    recordRecent(confirmedEnvId)
  }, [confirmedEnvId, select, recordRecent])
}

/** The Test or library Function an address opens; an empty one for a new Test, null for the plain address. */
function addressedEntity(params: URLSearchParams): string | null {
  if (params.get('newTest') === 'true') return ''
  return params.get('viewFunction') ?? params.get('editTest')
}

/** Reads whether an Environment is still there right before a run, and names the one that is gone. */
function useGoneEnvironment({
  environments,
  selected,
  select,
  readLatest,
}: {
  environments: { id: string; name: string }[]
  selected: string | null
  select: (envId: string | null) => void
  readLatest: () => Promise<{ id: string }[]>
}) {
  const [goneName, setGoneName] = useState<string | null>(null)
  // Each new number opens the Environment window.
  const [request, setRequest] = useState(0)
  // The Environment of the run that was asked for, named while the list still has it.
  const askedRef = useRef<{ id: string; name: string } | undefined>(undefined)

  const noteRun = (environmentId: string | null | undefined) => {
    askedRef.current = environments.find((env) => env.id === (environmentId ?? selected))
  }

  const report = useCallback(() => setGoneName(askedRef.current!.name), [])

  const canStart = useCallback(async (): Promise<boolean> => {
    // A failed read holds nothing back: the start itself answers then.
    const latest = await readLatest().catch(() => null)
    if (latest === null || latest.some((env) => env.id === askedRef.current?.id)) return true
    report()
    return false
  }, [readLatest, report])

  const close = () => {
    setGoneName(null)
    select(null)
  }

  return {
    noteRun,
    report,
    canStart,
    request,
    dialog: {
      gone: goneName === null ? null : { line: deletedLine('Environment', goneName), groups: [] },
      onCancel: close,
      onSelectNew: () => {
        close()
        setRequest((number) => number + 1)
      },
    },
  }
}

// Monotonic epoch keyed on drill changes; used to remount WorkflowCanvas so React Flow's d3-drag rebinds.
function useDrillEpoch(): number {
  const drillPathSerialized = useWorkflowStore((state) =>
    state.drillPath.map((e) => e.nodeId).join('/'),
  )
  const drillEpochRef = useRef(0)
  const prevPathRef = useRef(drillPathSerialized)
  if (prevPathRef.current !== drillPathSerialized) {
    drillEpochRef.current += 1
    prevPathRef.current = drillPathSerialized
  }
  return drillEpochRef.current
}

/** The session that takes changes: only a going run's, never one started outside the Workbench (REQ-3.2.1.2). */
function changeableSession(sessionId: string | null, runGoes: boolean, isTracked: boolean): string | null {
  return runGoes && !isTracked ? sessionId : null
}

// The last run has ended and left something the Reset button could clear.
function hasEndedRun(status: ReturnType<typeof useWorkbenchRun>['status'], isRunning: boolean): boolean {
  return status !== 'idle' && !isRunning && status !== 'paused'
}

// The Test the address names is neither open nor failed, and no question about the switch is open.
function isTestAwaited(named: string | null, openId: string | null, failedId: string | null, asking: boolean): boolean {
  return !!named && named !== openId && named !== failedId && !asking
}

// What the save dialog starts with: the open Test's name, nothing for a new Test.
function initialSaveValues(isNewTest: boolean, openName: string | null): { name: string } | undefined {
  return !isNewTest && openName ? { name: openName } : undefined
}

// Workbench page - Visual Workflow Builder Canvas
export function WorkbenchContainer(): ReactNode {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const followRun = useFollowRun()
  const { error: toastError } = useToast()
  const {
    environments,
    loaded: environmentsLoaded,
    readLatest: readLatestEnvironments,
  } = useEnvironments()
  const {
    selectedEnvironment,
    setSelectedEnvironment,
    recentEnvironments,
    recordRecent,
  } = useCanvasState(environments, environmentsLoaded)

  // Workflow store state
  const isDirty = useWorkflowStore((state) => state.isDirty)
  const hasOpenChanges = useWorkflowStore((state) => state.dirtyConfigNodeIds.length > 0)
  const canUndo = useWorkflowStore((state) => state.canUndo())
  const canRedo = useWorkflowStore((state) => state.canRedo())
  const nodes = useWorkflowStore((state) => state.nodes)
  const edges = useWorkflowStore((state) => state.edges)
  const pausedNodeId = useWorkflowStore((state) => state.pausedNodeId)
  const isCanvasReady = useWorkflowStore((state) => state.isCanvasReady)
  const deletedTestInfo = useDeletedTestStore((state) => state.info)
  const editingTestId = useWorkflowStore((state) => state.editingTestId)
  const editingTestName = useWorkflowStore((state) => state.editingTestName)
  // Library-View mode hides the Test-lifecycle action-bar controls (Close/Save/Edit).
  const functionViewMode = useWorkflowStore((state) => state.functionViewMode)

  // Active Function scope. Drives the Variable Manager layout (PARAMETERS /
  // VARIABLES groups, IN / OUT badges, scoped variable filtering) and the
  // expression autocomplete gating downstream.
  const functionScope = useFunctionScope()

  const isReadOnlyScope = useReadOnlyCanvas()
  const isMissingView = useWorkflowStore(isMissingFunctionView)
  const isDrilledIntoShared = useIsDrilledIntoShared()

  // ---- SESSION OWNERSHIP (single-active-session lock + live mirroring) ----
  const ownership = useSessionOwnership()
  const { isHolder, isMirroring, pushDraft, browsingAway, browseAway, rejoinMirror } = ownership

  // This tab mirrors the holder and browses nothing of its own.
  const watching = isMirroring && !browsingAway

  useBrowseAwayOnNavigation(searchParams, browseAway)

  const drillEpoch = useDrillEpoch()

  // Workbench ephemeral execution
  const goneEnvironment = useGoneEnvironment({
    environments,
    selected: selectedEnvironment,
    select: setSelectedEnvironment,
    readLatest: readLatestEnvironments,
  })
  // What the address named when the page opened goes before the run the session holds.
  const [addressedId] = useState(() => addressedEntity(searchParams))
  const workbenchRun = useWorkbenchRun({
    onRunStarted: recordRecent,
    onEnvironmentGone: goneEnvironment.report,
    followRun,
    addressedId,
    isWatching: isMirroring,
  })
  const {
    status: workbenchStatus,
    sessionId,
    currentBlock,
    testId: recoveredTestId,
    isSessionRecoveryComplete,
    isRunning: workbenchIsRunning,
    executionId,
    parentExecutionId,
    isTrackedRun,
    startRun,
    startDebugRun,
    runStandaloneFunction,
    stopRun: stopWorkbenchRun,
    continueExecution,
    skipBlockAtPause,
    stepOver,
    stepInto,
    repeatStep,
    repeatBlockDraft,
    updateBreakpoints,
    updateSkippedNodes: updateWorkbenchSkippedNodes,
    reset: resetWorkbenchRun,
    registerVariableHandler,
    registerTrackedTerminalHandler,
    attachToAnnouncedRun,
    detachFromAnnouncedRun,
  } = workbenchRun

  // ---- RUN MIRROR (the announced run, followed to its end whoever holds the session) ----
  const { mirroredRun } = useRunMirror({
    run: ownership.mirroredRun,
    isMirroring,
    browsingAway,
    isHolderGone: ownership.holderKind === null,
    localSessionId: sessionId,
    followRun,
    attach: (run) => {
      // An assistant's run plays where the viewer sees it: the canvas's own Fit View (RUNM-11).
      if (run.startedBy === 'assistant') useWorkflowStore.getState().requestFitView()
      attachToAnnouncedRun(run).catch(alreadyReported)
    },
    detach: detachFromAnnouncedRun,
  })
  useKeepRunEnvironment({
    run: ownership.mirroredRun,
    isHolder,
    isWatching: watching,
    browsingAway,
    readEnvironments: readLatestEnvironments,
    select: setSelectedEnvironment,
    recordRecent,
  })

  // A tab that took the session over keeps the result; reloaded, only during an assistant's run of one Test.
  const wasMirroringRef = useRef(isMirroring)
  useEffect(() => {
    const tookOver = wasMirroringRef.current && isHolder
    wasMirroringRef.current = isMirroring
    if (tookOver && followRun !== null) void navigate({ search: globalThis.location.search }, { replace: true, state: null })
  }, [isHolder, isMirroring, followRun, navigate])

  // The canvas follows execution during a debug pause: drill into the paused Function, keep the view in it.
  useDebugDrillSync({
    pausedNodeId,
    isPaused: workbenchStatus === 'paused',
    toastError,
  })

  // Breakpoint toggles reach the engine during a debug run; a plain Run takes none.
  useEffect(() => {
    if (!sessionId) return
    if (workbenchStatus !== 'running' && workbenchStatus !== 'paused') return
    return useWorkflowStore.subscribe(
      (state) => state.breakpoints,
      (breakpoints) => {
        if (!useCanvasOptionsStore.getState().debugsRun) return
        updateBreakpoints(Array.from(breakpoints)).catch(alreadyReported)
      }
    )
  }, [sessionId, workbenchStatus, updateBreakpoints])

  // V-CANVAS-04: execution is active when status is not idle
  const executionActive = workbenchStatus !== 'idle'

  // ---- SESSION ARTIFACTS (chip + sheet + warn-on-wipe guards) ----
  const [artifactsSheetOpen, setArtifactsSheetOpen] = useState(false)
  const isTracked = !!(executionId || parentExecutionId || isTrackedRun)
  const runGoes = workbenchStatus === 'running' || workbenchStatus === 'paused'
  const changeableSessionId = changeableSession(sessionId, runGoes, isTracked)
  const keepsFiles = useCanvasOptionsStore((state) => state.keepsFiles)
  const sessionArtifacts = useSessionArtifacts({
    sessionActive: sessionId !== null || keepsFiles,
    running: workbenchIsRunning,
    sheetOpen: artifactsSheetOpen,
  })
  // Tracked sessions never warn - their artifacts persist in the permanent store.
  const sessionArtifactWarnCount = isTracked ? 0 : sessionArtifacts.count

  // ---- RUNTIME OPTIONS (held by the open canvas over the saved defaults) ----
  const { options: runtimeOptions, defaults: runtimeDefaults } = useRuntimeOptions()
  const changeRuntimeOptions = useCallback(
    (change: () => void) => {
      const before = readRuntimeOptions()
      change()
      const after = readRuntimeOptions()
      if (!changeableSessionId) return
      const changed = Object.fromEntries(
        Object.entries(after).filter(([key, value]) => before[key as keyof RuntimeOptions] !== value),
      ) as Partial<RuntimeOptions>
      pushRuntimeOptions(changeableSessionId, changed, toastError)
    },
    [changeableSessionId, toastError],
  )
  const { remove: removeArtifact } = sessionArtifacts
  const handleDownloadArtifact = useCallback(
    (path: string) => {
      void workbenchApi.downloadSessionArtifact(path).catch((err: unknown) => {
        toastError(toFailureDetail(err).message, 'Download Failed')
      })
    },
    [toastError]
  )
  const handleDeleteArtifact = useCallback(
    (path: string) => {
      void removeArtifact(path).catch((err: unknown) => {
        toastError(
          `The file is still in the session: ${toFailureDetail(err).message}`,
          'Delete Failed'
        )
      })
    },
    [removeArtifact, toastError]
  )
  // Reopen attempt on the chip: raise + pulse the open sheet instead of a no-op.
  const handleOpenArtifacts = useCallback(() => {
    if (artifactsSheetOpen) {
      refocusSheet('session-artifacts')
      return
    }
    setArtifactsSheetOpen(true)
  }, [artifactsSheetOpen])

  // ---- TEST DATA (chip + sheet, TDATA-3) ----
  const [testDataOpen, setTestDataOpen] = useState(false)
  const testDataActivity = useTestDataActivity(editingTestId)
  const handleOpenTestData = useCallback(() => {
    if (testDataOpen) {
      refocusSheet('testdata')
      return
    }
    setTestDataOpen(true)
  }, [testDataOpen])

  // Running or paused: the panel's live and expression state; its pencil and row delete read runStatus (VMGR-107).
  const variableEditingLocked = runGoes

  // ---- VARIABLE MANAGEMENT HOOK ----
  const varMgmt = useVariableManagement(sessionId, registerVariableHandler)

  // ---- RESET WINDOW AND FILE WINDOW ----
  const { prepareReset } = varMgmt
  const handleReset = useCallback(
    (choices: ResetChoices) => {
      // The values are the holder's.
      if (!isMirroring) prepareReset(choices)
      resetWorkbenchRun(choices)
    },
    [isMirroring, prepareReset, resetWorkbenchRun],
  )
  const runWindows = useRunWindows({
    canReset: hasEndedRun(workbenchStatus, workbenchIsRunning),
    fileCount: sessionArtifactWarnCount,
    onReset: handleReset,
    canStart: goneEnvironment.canStart,
  })
  const hasLines = useLogStore((state) => state.entries.length > 0)
  const hasBlockStates = useShownBlocks((blocks) => blocks !== null && Object.keys(blocks).length > 0)
  const hasRunRemains = hasLines || hasBlockStates
  const handleCanvasReset = useCallback(() => {
    resetWorkbenchRun()
  }, [resetWorkbenchRun])

  // ---- MIRROR VARIABLE PULSE (watch-mode changed-row cue) ----
  const recentlyChangedVars = useMirrorVariablePulse(isMirroring, varMgmt.recentlyChangedPaths)

  // ---- RUN-CONFLICT GUARD (an open Edit window's unsaved change holds run/resume) ----
  const conflictGuard = useRunConflictGuard()

  // ---- VALIDATION HOOK ----
  // clearDraft is wired via ref to break circular dep with lifecycle hook
  const clearDraftRef = useRef<() => void>(() => {})
  const validationHook = useValidation(() => { clearDraftRef.current() })

  // ---- LIFECYCLE HOOK ----
  // Shared dialog state setters are wired via refs to break circular dep with save hook
  const setShowSwitchTestDialogRef = useRef<(show: boolean) => void>(() => {})
  const setIsNewTestModeRef = useRef<(mode: boolean) => void>(() => {})

  const handleCanvasLeft = useCallback(() => leaveIdleCanvas(toastError), [toastError])

  const lifecycle = useTestLifecycle({
    onCanvasLeft: handleCanvasLeft,
    setValidationErrors: validationHook.setValidationErrors,
    setValidationFatal: validationHook.setValidationFatal,
    setValidationMode: validationHook.setValidationMode,
    setShowValidationErrorDialog: validationHook.setShowValidationErrorDialog,
    isMirroring,
    browsingAway,
    isRoleKnown: isHolder || isMirroring,
    workbenchStatus,
    isSessionRecoveryComplete,
    recoveredTestId,
    followsRun: parentExecutionId !== null,
    isTrackedRun: isTracked,
    setShowSwitchTestDialog: (show: boolean) => { setShowSwitchTestDialogRef.current(show) },
    setIsNewTestMode: (mode: boolean) => { setIsNewTestModeRef.current(mode) },
  })

  // Wire clearDraft ref now that lifecycle is created
  clearDraftRef.current = lifecycle.clearDraft

  // A frame sent before the unsaved edits are back would end the secrets WAVE keeps for them (REQ-5.2.7.16).
  useHolderDraftStream(isHolder && lifecycle.isCanvasInPlace, pushDraft)

  useInheritRefresh(ownership.inheritRefreshTick, lifecycle.loadTest)

  // ---- RUN HOOK ----
  const runHook = useTestRun({
    selectedEnvironment,
    startRun,
    startDebugRun,
    runStandaloneFunction,
    stopWorkbenchRun,
    updateWorkbenchSkippedNodes,
    workbenchStatus,
    readStagedOverrides: varMgmt.readStagedOverrides,
    prepareReset,
    askBeforeRun: runWindows.askBeforeRun,
    setValidationErrors: validationHook.setValidationErrors,
    setValidationFatal: validationHook.setValidationFatal,
    setValidationMode: validationHook.setValidationMode,
    setShowValidationErrorDialog: validationHook.setShowValidationErrorDialog,
    isMirroring,
  })
  // Each start notes its Environment first, which the page names when it turns out to be deleted.
  const { noteRun } = goneEnvironment
  const handleRun: typeof runHook.handleRun = (scope, environmentId) => {
    noteRun(environmentId)
    return runHook.handleRun(scope, environmentId)
  }
  const handleDebug: typeof runHook.handleDebug = (scope, environmentId) => {
    noteRun(environmentId)
    return runHook.handleDebug(scope, environmentId)
  }
  const handleAdHocRun: typeof runHook.handleAdHocRun = (action, nodeId, options) => {
    noteRun(options?.environmentId)
    return runHook.handleAdHocRun(action, nodeId, options)
  }
  const adHocEnvironment = useMemo(
    () => ({
      selected: selectedEnvironment,
      select: setSelectedEnvironment,
      readLatest: readLatestEnvironments,
      recent: recentEnvironments,
      openTestName: editingTestName,
    }),
    [selectedEnvironment, setSelectedEnvironment, readLatestEnvironments, recentEnvironments, editingTestName],
  )

  // ---- SAVE HOOK ----
  const saveHook = useTestSave({
    pendingEditTestId: lifecycle.pendingEditTestId,
    setPendingEditTestId: lifecycle.setPendingEditTestId,
    loadTest: lifecycle.loadTest,
    clearDraft: lifecycle.clearDraft,
    resetWorkbenchRun: handleCanvasReset,
    setValidationErrors: validationHook.setValidationErrors,
    setValidationFatal: validationHook.setValidationFatal,
    setValidationMode: validationHook.setValidationMode,
    setShowValidationErrorDialog: validationHook.setShowValidationErrorDialog,
  })

  // ---- CLOSE / SWITCH HOOK ----
  const noteCloseRef = useRef<() => void>(() => {})
  const handleCanvasClosed = useCallback(() => {
    noteCloseRef.current()
    if (isMirroring) browseAway()
  }, [isMirroring, browseAway])

  const closeHook = useTestClose({
    executionActive,
    onCanvasClosed: handleCanvasClosed,
    pendingEditTestId: lifecycle.pendingEditTestId,
    setPendingEditTestId: lifecycle.setPendingEditTestId,
    loadTest: lifecycle.loadTest,
    clearDraft: lifecycle.clearDraft,
    resetWorkbenchRun: handleCanvasReset,
    setIsDirectSaving: saveHook.setIsDirectSaving,
    saveAndCloseModeRef: saveHook.saveAndCloseModeRef,
    setShowSaveDialog: saveHook.setShowSaveDialog,
    setValidationErrors: validationHook.setValidationErrors,
    setValidationFatal: validationHook.setValidationFatal,
    setValidationMode: validationHook.setValidationMode,
    setShowValidationErrorDialog: validationHook.setShowValidationErrorDialog,
    isMirroring,
  })

  // Wire the refs now that close/save hooks are created
  setShowSwitchTestDialogRef.current = closeHook.setShowSwitchTestDialog
  setIsNewTestModeRef.current = saveHook.setIsNewTestMode

  // Library-View boot: when the URL carries ?viewFunction, stage the read-only
  // Function canvas (no parent Test). Opening over unsaved work routes through
  // the switch-confirm dialog instead of discarding it. No-op for normal Tests.
  useFunctionView({
    executionActive,
    isSessionRecoveryComplete,
    setShowSwitchDialog: closeHook.setShowSwitchTestDialog,
    setPendingEditTestId: lifecycle.setPendingEditTestId,
    onCanvasLeft: handleCanvasLeft,
  })

  // ---- ADDRESS (the open Test or View and the Function inside it) ----
  const isAskingSwitch = closeHook.showSwitchTestDialog || lifecycle.pendingEditTestId !== null
  const { putBack, noteClose } = useWorkbenchAddress({
    watching,
    asking: isAskingSwitch,
    toastError,
  })
  noteCloseRef.current = noteClose
  const handleKeepOpen = () => {
    closeHook.handleViewPendingWorkflow()
    putBack()
  }

  // A library Function Block that lands on the canvas, or opens inside a body, reads its contract (REQ-3.1.2.4).
  useFunctionContracts()

  // ---- KEYBOARD SHORTCUTS ----
  const { handleUndo, handleRedo } = useKeyboardShortcuts(runGoes || isMirroring)

  // Cmd/Ctrl+S saves the open Test (disabled on read-only historical canvases).
  useSaveShortcut({
    onSave: () => {
      saveHook.handleSaveClick().catch(alreadyReported)
    },
    disabled: isReadOnlyScope || isMirroring,
  })

  // ---- FOCUS CURRENT (run controls: center the paused/running block) ----
  const focusTarget = resolveFocusTarget({
    pausedNodeId,
    currentBlock,
  })
  const handleFocusCurrent = useFocusCurrent(focusTarget)

  // ---- FOLLOW CHANGES (watch-mode: recenter on each live build change) ----
  // Browsing away drops the toggle: a free browser tracks nothing.
  const { following: isFollowingChanges, toggleFollow } = useFollowChanges(watching)

  // Rejoin from the banner: converge back on the holder's surface, whose address is the plain one.
  const browsesAnAddress = searchParams.has('editTest') || searchParams.has('viewFunction')
  const announcedTestId = ownership.mirroredRun?.testId ?? null
  const { loadTest } = lifecycle
  const handleWatchSession = useCallback(() => {
    if (browsesAnAddress) void navigate('/workbench')
    rejoinMirror()
    // With no frame of the holder kept, the run's Test comes from the server.
    if (announcedTestId === null || useWorkflowStore.getState().nodes.length > 0) return
    loadTest(announcedTestId, { silentNotFound: true }).catch(alreadyReported)
  }, [browsesAnAddress, navigate, rejoinMirror, announcedTestId, loadTest])

  const connectionHref =
    ownership.holderKind === 'mcp'
      ? `/settings/mcp?session=${ownership.mcpSessionId ?? ''}`
      : `/settings/server?session=${ownership.browserSessionId ?? ''}`

  // ---- UNDO/REDO TOASTS ----
  // Mirrors the store's lastAnnouncement to a stack-collapsing toast so
  // sighted users see what their last undo/redo affected. Screen-reader
  // announcement (live region) is unchanged.
  useUndoRedoToasts()

  // A tab that came to follow a run started outside the Workbench goes to its results at the end (REQ-3.2.1.1).
  useEffect(() => {
    registerTrackedTerminalHandler((execId: string) => {
      useWorkflowStore.getState().reset()
      closeCanvas(toastError).catch(alreadyReported)
      void navigate(`/executions/${execId}`)
    })
    return () => {
      registerTrackedTerminalHandler(null)
    }
  }, [registerTrackedTerminalHandler, navigate, toastError])

  // ---- RENDER-TIME COMPUTED VALUES ----

  // Dismiss behavior lives in ./deleted-test-dismiss; this is wiring only.
  const lifecycleClearDraft = lifecycle.clearDraft
  const handleDismissDeletedTest = useCallback(() => {
    dismissDeletedTest({ resetWorkbenchRun: handleCanvasReset, toastError, clearDraft: lifecycleClearDraft, holdsSession: isHolder })
  }, [handleCanvasReset, toastError, lifecycleClearDraft, isHolder])

  // Detect incoming test switch synchronously during render (not in effect)
  // so the overlay appears on the SAME frame as the URL change, before the
  // browser paints the old canvas. Effects fire AFTER paint, which is too late.
  const pendingEditTest = searchParams.get('editTest')
  const failedTestId = useWorkflowStore((state) => state.failedTestId)
  const isTestSwitchPending = isTestAwaited(pendingEditTest, editingTestId, failedTestId, isAskingSwitch)

  // Contextual loading message for canvas overlay
  const loadingMessage = (lifecycle.isLoadingTest || isTestSwitchPending) ? 'Loading test…' : 'Preparing workbench…'

  // Map workbench status to workflow status for CanvasActionBar and CanvasBreadcrumbBar
  const canvasStatus = workbenchStatus

  const saveInitialValues = initialSaveValues(saveHook.isNewTestMode, editingTestName)

  // Derive the paused node's normalized element type so the Paused Toolbar
  // can disable Skip Block on diverging parents (if-else, assert-split,
  // switch). Engine names ('switch-case', 'assert' + mode='split') are
  // normalized to the canonical synonyms the backend uses for rejection.
  const pausedElementType = derivePausedElementType(pausedNodeId, nodes)

  // Name the currently-open entity for the switch-confirm dialog (Test vs Function).
  const switchEntity = deriveSwitchEntity(functionViewMode, editingTestName)

  return (
    <WorkbenchRunSharedContext.Provider value={workbenchRun}>
    <div data-testid="canvas-page" className="flex h-full flex-col">
      <WorkbenchShell
        mode="live"
        actionBar={
          <LiveActionBar
            status={canvasStatus}
            isDirty={isDirty || saveHook.isDirectSaving}
            canUndo={canUndo}
            canRedo={canRedo}
            editingLocked={isMirroring}
            mirroredRun={
              mirroredRun
                ? {
                    environmentName: mirroredRun.environmentName,
                    hasCurrentBlock: currentBlock !== null,
                  }
                : null
            }
            watchersCount={isHolder ? ownership.watchers : 0}
            isEditingTest={!!editingTestId}
            showTestControls={!functionViewMode}
            showRunControls={!isMissingView}
            showReadOnlyChrome={isDrilledIntoShared}
            selectedEnvironment={selectedEnvironment}
            availableEnvironments={environments}
            recentEnvironments={recentEnvironments}
            openEntityName={functionViewMode?.name ?? editingTestName}
            runtimeOptions={runtimeOptions}
            runtimeDefaults={runtimeDefaults}
            onClose={closeHook.handleClose}
            onSave={() => { saveHook.handleSaveClick().catch(alreadyReported) }}
            onEdit={saveHook.handleEditClick}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onEnvironmentChange={setSelectedEnvironment}
            onEnvironmentWindowOpened={readLatestEnvironments}
            environmentRequest={goneEnvironment.request}
            onRun={conflictGuard.guard(handleRun)}
            onDebug={conflictGuard.guard(handleDebug)}
            onContinue={conflictGuard.guard(continueExecution)}
            onSkipBlock={conflictGuard.guard(skipBlockAtPause)}
            onStepOver={conflictGuard.guard(stepOver)}
            onStepInto={conflictGuard.guard(stepInto)}
            onRepeatStep={conflictGuard.guard(repeatStep)}
            pausedElementType={pausedElementType}
            onStop={(mode) => { runHook.handleStop(mode).catch(alreadyReported) }}
            onFocusCurrent={handleFocusCurrent}
            onRuntimeOptionsChange={(changes) =>
              changeRuntimeOptions(() => useCanvasOptionsStore.getState().setRuntimeOptions(changes))
            }
            onRestoreRuntimeDefaults={() =>
              changeRuntimeOptions(() => useCanvasOptionsStore.getState().restoreRuntimeOptions())
            }
          />
        }
        breadcrumbBar={
          <LiveBreadcrumbBar
            status={canvasStatus}
            hasRunRemains={hasRunRemains}
            artifactsCount={sessionArtifacts.count}
            testDataUploading={testDataActivity.uploads > 0}
            testDataInterrupted={testDataActivity.interruptions > 0}
            onReset={runWindows.requestReset}
            onOpenArtifacts={handleOpenArtifacts}
            onOpenTestData={handleOpenTestData}
          />
        }
        mirrorBanner={
          isMirroring ? (
            <MirrorBanner
              holderLabel={ownership.holderLabel ?? ''}
              holderKind={ownership.holderKind}
              runActive={ownership.mirroredRun !== null}
              watchKind={ownership.watchKind}
              browsing={browsingAway}
              onWatchSession={handleWatchSession}
              onTakeOver={ownership.takeOver}
              connectionHref={connectionHref}
              isFollowing={isFollowingChanges}
              onToggleFollow={toggleFollow}
            />
          ) : null
        }
        palette={isMissingView ? null : <LivePalette />}
        canvas={
          <AdHocActionsProvider
            dispatch={conflictGuard.guard(handleAdHocRun)}
            repeatBlockDraft={conflictGuard.guard(repeatBlockDraft)}
            offered={runHook.adHocOffered}
            environment={adHocEnvironment}
          >
            <WorkflowCanvas
              key={`drill:${drillEpoch}`}
              executionStatus={canvasStatus}
              hasRunRemains={hasRunRemains}
              onReset={runWindows.requestReset}
              sessionId={changeableSessionId ?? undefined}
              readOnly={isReadOnlyScope || isMirroring}
            />
            <CanvasLoadingOverlay
              isReady={isCanvasReady && !isTestSwitchPending}
              message={loadingMessage}
            />
          </AdHocActionsProvider>
        }
        renderConsole={(slot) => (
          <LiveConsole sessionId={sessionId} name={switchEntity.currentName} {...slot} />
        )}
        renderVariableManager={(slot) => (
          <LiveVariableManager
            {...slot}
            readOnly={isMirroring || isMissingView}
            variables={varMgmt.displayVariables}
            unsavedSecretIds={varMgmt.unsavedSecretIds}
            changedSecretIds={varMgmt.changedSecretIds}
            runtimeValues={varMgmt.runtimeValues}
            isExecuting={variableEditingLocked}
            runStatus={workbenchStatus}
            onCreateVariable={varMgmt.handleCreateParameter}
            onVariableEdit={varMgmt.handleVariableWindowSave}
            onVariableCurrentEdit={varMgmt.handleVariableCurrentEdit}
            appliedOverrides={varMgmt.appliedOverrides}
            runStartSnapshot={varMgmt.runStartSnapshot}
            runStartElementTypes={varMgmt.runStartElementTypes}
            onVariableDelete={varMgmt.handleVariableDelete}
            validateExpressionCycle={varMgmt.validateExpressionCycle}
            outputBoundVarNames={varMgmt.outputBoundVarNames}
            workflowReferencedVarNames={varMgmt.workflowReferencedVarNames}
            recentlyChanged={recentlyChangedVars}
            isMirroring={isMirroring}
            availableVariables={varMgmt.availableVariablesForManager}
            scope={functionScope}
            persistenceKey={editingTestId ?? null}
            sessionId={sessionId}
          />
        )}
      />

      <WorkbenchDialogs
        showSaveDialog={saveHook.showSaveDialog}
        onCloseSaveDialog={saveHook.handleCloseSaveDialog}
        onSaveTest={saveHook.handleSave}
        saveMode={saveHook.isNewTestMode || !editingTestId ? 'create' : 'edit'}
        saveWorkflowData={saveHook.isNewTestMode ? { nodes: [], edges: [] } : { nodes, edges }}
        saveTestId={saveHook.isNewTestMode ? undefined : editingTestId ?? undefined}
        saveInitialValues={saveInitialValues}
        showCloseConfirmDialog={closeHook.showCloseConfirmDialog}
        onCloseConfirmDialog={closeHook.handleCloseConfirmDialog}
        onSaveAndClose={closeHook.handleSaveAndClose}
        onDiscardAndClose={closeHook.handleDiscardAndClose}
        onDiscardAndStay={closeHook.handleDiscardAndStay}
        isSaving={saveHook.isSaving}
        isDirty={isDirty}
        hasOpenChanges={hasOpenChanges}
        executionActive={executionActive}
        sessionArtifactCount={sessionArtifactWarnCount}
        uploadCount={testDataActivity.uploads}
        resetDialog={{ ...runWindows.resetDialog, isWatching: isMirroring, entityKind: switchEntity.entityKind }}
        filesDialog={runWindows.filesDialog}
        showEditModeNag={closeHook.showEditModeNag}
        onCloseEditModeNag={closeHook.handleCloseEditModeNag}
        showSwitchTestDialog={closeHook.showSwitchTestDialog}
        switchEntityKind={switchEntity.entityKind}
        currentTestName={switchEntity.currentName}
        onViewPendingWorkflow={handleKeepOpen}
        onSaveAndSwitch={closeHook.handleSwitchTestSave}
        onDiscardAndSwitch={closeHook.handleSwitchTestDiscard}
        isRunning={workbenchIsRunning}
        pendingDeleteVarId={varMgmt.pendingDeleteVarId}
        pendingDeleteVarName={varMgmt.pendingDeleteVarName}
        pendingDeleteDescription={varMgmt.pendingDeleteDescription}
        onCloseDeleteVar={varMgmt.cancelPendingDelete}
        onConfirmDeleteVar={varMgmt.confirmVariableDelete}
        editingTestId={editingTestId}
        editingTestName={editingTestName}
        showEditMetadataDialog={saveHook.showEditMetadataDialog}
        onCloseEditMetadata={saveHook.handleCloseEditMetadataDialog}
        onSaveMetadata={saveHook.handleEditMetadataSave}
        showValidationErrorDialog={validationHook.showValidationErrorDialog}
        validationFatal={validationHook.validationFatal}
        validationErrors={validationHook.validationErrors}
        validationMode={validationHook.validationMode}
        isFixingTest={validationHook.isFixingTest}
        onValidationClose={validationHook.handleValidationClose}
        onNavigateToIssue={validationHook.navigateToIssue}
        onFixAll={validationHook.canFixAll ? validationHook.handleFixAll : undefined}
        onDeleteFatalTest={validationHook.validationFatal ? validationHook.handleDeleteFatalTest : undefined}
        deletedTestInfo={deletedTestInfo}
        onDismissDeletedTest={handleDismissDeletedTest}
        newerSavedVersionName={lifecycle.newerSavedVersion?.testName ?? null}
        onKeepSavedVersion={lifecycle.keepSavedVersion}
        onRestoreDraftEdits={lifecycle.restoreDraftEdits}
      />
      <GonePicksDialog {...goneEnvironment.dialog} />
      <SessionArtifactsSheet
        open={artifactsSheetOpen}
        onClose={() => setArtifactsSheetOpen(false)}
        items={sessionArtifacts.items}
        count={sessionArtifacts.count}
        totalBytes={sessionArtifacts.totalBytes}
        pollError={sessionArtifacts.pollError}
        isTracked={isTracked}
        running={workbenchIsRunning}
        onRefresh={() => { sessionArtifacts.refresh().catch(alreadyReported) }}
        onDownload={handleDownloadArtifact}
        onDelete={handleDeleteArtifact}
      />
      <TestDataSheet
        open={testDataOpen}
        onClose={() => setTestDataOpen(false)}
        testId={editingTestId}
        readOnly={isMirroring}
      />
      <StopConfirmationDialog
        open={runHook.showStopConfirmDialog}
        mode={runHook.pendingStopMode}
        onCancel={runHook.handleStopConfirmCancel}
        onConfirm={(mode) => { runHook.handleStopConfirm(mode).catch(alreadyReported) }}
      />
      <CurrentEditRunConflictDialog
        isOpen={conflictGuard.isOpen}
        entries={conflictGuard.entries}
        isSaving={conflictGuard.isSaving}
        onCancel={conflictGuard.onCancel}
        onDrop={conflictGuard.onDrop}
        onSave={conflictGuard.onSave}
      />
      <TakeOverWaitingDialog
        open={ownership.isRequestingTakeover}
        holderLabel={ownership.holderLabel ?? ''}
        holderKind={ownership.holderKind ?? 'person'}
        onCancel={ownership.cancelRequest}
        onForce={ownership.forceTakeOver}
      />
      <TakeOverApprovalDialog
        open={ownership.pendingTakeover !== null}
        onHandOver={ownership.approve}
        onDeny={ownership.deny}
      />
      <TakeOverResultDialog
        open={ownership.takeoverResult !== null}
        outcome={ownership.takeoverResult ?? 'denied'}
        onClose={ownership.dismissTakeoverResult}
      />
    </div>
    </WorkbenchRunSharedContext.Provider>
  )
}
