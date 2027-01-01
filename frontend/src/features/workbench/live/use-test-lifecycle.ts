/**
 * Test Lifecycle Hook - Test restoration, draft persistence, and URL-driven test switching
 *
 * Handles session recovery, persisted test restoration, draft auto-save/restore,
 * the Test the address names (?editTest), ?newTest, and system variable refresh.
 */

import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { useSearchParams, useLocation } from 'react-router-dom'
import { clearTestDraft, readTestDraft, useDraftPersistence, type WorkflowNode, type WorkflowEdge } from '@/features/workbench/hooks/use-draft-persistence'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { useWorkbenchSessionStore } from '@/features/workbench/stores/workbench-session-store'
import type {
  ValidationError,
  ValidationDialogMode,
} from '@/features/workbench/common/canvas/dialogs/validation-error-dialog'
import { useIsFilledIn } from './use-workbench-address'
import { convertSystemVariables } from './variable-helpers'
import { SAVE_RESYNC_OWNER, sanitizeEdgesForSave, sanitizeNodesForDraft } from './save-utils'
import { canvasLocalFunctionBodies } from '@/features/workbench/lib/canonical-workflow'
import { reconcileOutputBindingVariables, useLoadTest, type LoadTestOptions, type LoadTestResult } from './use-load-test'
import { isTestNotFound, useDeletedTestStore } from '@/features/workbench/stores/deleted-test-store'
import { fetchSystemVariables } from '@/features/settings/api/global-variables/crud'
import { fetchTest } from '@/features/tests/api/crud'
import { usePageBlock } from '@/hooks/use-page-block'
import { startBlockingRead } from '@/hooks/use-blocking-reads'
import { toFailureDetail } from '@/lib/failure-detail'
import type { FailedRead } from '@/stores/page-block-store'
import { usePageBlockStore } from '@/stores/page-block-store'
import { alreadyReported } from '@/lib/already-reported'
import { CANVAS_FIT_PADDING } from '@/features/workbench/common/canvas/workflow-canvas/use-canvas-fitview'

const SYSTEM_VARIABLES_LABEL = 'system variables'
const NEXT_TEST_LABEL = 'the next Test of this run'

const TERMINAL_WORKBENCH_STATUSES: ReadonlySet<string> = new Set(['passed', 'failed', 'stopped', 'skipped'])

type SystemVariablesRead = Awaited<ReturnType<typeof fetchSystemVariables>>

interface SystemVariablesSink {
  store: (systemVars: SystemVariablesRead) => void
  block: (failure: FailedRead) => void
  clear: (label: string) => void
}

function applySystemVariablesResult(
  result: PromiseSettledResult<SystemVariablesRead>,
  sink: SystemVariablesSink,
): void {
  if (result.status === 'fulfilled') {
    sink.store(result.value)
    sink.clear(SYSTEM_VARIABLES_LABEL)
    return
  }
  sink.block({
    label: SYSTEM_VARIABLES_LABEL,
    detail: toFailureDetail(result.reason),
    retry: () => retrySystemVariables(sink),
  })
}

async function retrySystemVariables(sink: SystemVariablesSink): Promise<void> {
  const [result] = await Promise.allSettled([fetchSystemVariables()])
  applySystemVariablesResult(result, sink)
  if (result.status === 'rejected') throw result.reason
}

/**
 * Backend variable metadata as workbench namespace entries (name and type only).
 *
 * Exported for direct unit testing - not intended for cross-module use.
 */
export function toNamespaceEntries(
  vars: ReadonlyArray<{ name: string; type: string }>,
): Array<{ name: string; type: string }> {
  return vars.map((v) => ({ name: v.name, type: v.type }))
}

const SUITES_LABEL = 'suite variables'

type TestSuites = Pick<Awaited<ReturnType<typeof fetchTest>>, 'suite_ids' | 'suite_variables' | 'regression_variables'>

const NO_SUITES: TestSuites = {}

/** Store the suites a test is in and the suite and regression variables its expressions can read. */
function applyTestSuites(
  details: TestSuites,
  setNamespaceVariables: (namespace: 'suite' | 'regression', entries: Array<{ name: string; type: string }>) => void,
): void {
  setNamespaceVariables('suite', toNamespaceEntries(details.suite_variables ?? []))
  setNamespaceVariables('regression', toNamespaceEntries(details.regression_variables ?? []))
  useWorkflowStore.getState().setEditingTestSuiteIds(details.suite_ids ?? [])
}

/** A run still going is at another Test than this one. */
function hasRunMovedOn(testId: string, runTestId: string | null, status: string): boolean {
  return runTestId !== null && runTestId !== testId && !TERMINAL_WORKBENCH_STATUSES.has(status)
}

/** The open Test has no Blocks on the canvas, no load on its way, and no run that has moved on for the recovery to load. */
function needsReload(testId: string, canvasEmpty: boolean, runTestId: string | null, status: string): boolean {
  if (!canvasEmpty || useWorkflowStore.getState().openingTestId === testId) return false
  return !hasRunMovedOn(testId, runTestId, status)
}

/** A reload left unsaved edits of this Test in its draft. */
function hasDraftEdits(testId: string | null): testId is string {
  return testId !== null && readTestDraft(testId)?.isDirty === true
}

/** Opening a Test ends the run on the canvas, unless it is a run of that very Test. */
function leavesRunBehind(status: string, runGoesAlong: boolean): boolean {
  return status !== 'idle' && !runGoesAlong
}

export interface TestLifecycleResult {
  // Draft persistence
  draft: ReturnType<typeof useDraftPersistence>['draft']
  saveDraft: ReturnType<typeof useDraftPersistence>['saveDraft']
  clearDraft: ReturnType<typeof useDraftPersistence>['clearDraft']

  // Loading state
  isLoadingTest: boolean
  /** False until a page load has the open test, or the draft, and its unsaved edits back on the canvas. */
  isCanvasInPlace: boolean

  // Pending test to load (for switch-test scenario)
  pendingEditTestId: string | null
  setPendingEditTestId: (id: string | null) => void

  // The loadTest function
  loadTest: (testId: string, options?: LoadTestOptions) => Promise<void>

  // A saved test's draft that started from an older saved version (REQ-5.2.1.22)
  newerSavedVersion: LoadTestResult['newerSavedVersion']
  restoreDraftEdits: LoadTestResult['restoreDraftEdits']
  keepSavedVersion: LoadTestResult['keepSavedVersion']
}

export interface UseTestLifecycleParams {
  setValidationErrors: (errors: ValidationError[]) => void
  setValidationFatal: (fatal: boolean) => void
  setValidationMode: (mode: ValidationDialogMode) => void
  setShowValidationErrorDialog: (show: boolean) => void
  /** The open canvas gives way to another one, with nothing to ask. */
  onCanvasLeft?: () => void
  /** Session-ownership mirror: a mirrored stream must never autosave as a local draft. */
  isMirroring?: boolean
  /** A watcher browsing on its own: its opens read their own suites. */
  browsingAway?: boolean
  /** False until this page knows whether the tab holds the session or watches it. */
  isRoleKnown?: boolean
  workbenchStatus: string
  isSessionRecoveryComplete: boolean
  recoveredTestId: string | null
  /** The run on screen is a Suite or Regression run, which moves on from Test to Test. */
  followsRun?: boolean
  /** The run on screen was started outside the Workbench: its Test loads also when it was over before. */
  isTrackedRun?: boolean
  setShowSwitchTestDialog: (show: boolean) => void
  setIsNewTestMode: (mode: boolean) => void
}

export function useTestLifecycle(params: UseTestLifecycleParams): TestLifecycleResult {
  const {
    setValidationErrors,
    setValidationFatal,
    setValidationMode,
    setShowValidationErrorDialog,
    isMirroring = false,
    onCanvasLeft,
    browsingAway = false,
    isRoleKnown = true,
    workbenchStatus,
    isSessionRecoveryComplete,
    recoveredTestId,
    followsRun = false,
    isTrackedRun = false,
    setShowSwitchTestDialog,
    setIsNewTestMode,
  } = params
  const [searchParams, setSearchParams] = useSearchParams()

  // Workflow store state
  const isDirty = useWorkflowStore((state) => state.isDirty)
  const hasDirtySheets = useWorkflowStore((state) => state.dirtyConfigNodeIds.length > 0)
  const nodes = useWorkflowStore((state) => state.nodes)
  const edges = useWorkflowStore((state) => state.edges)
  const viewport = useWorkflowStore((state) => state.viewport)
  const isCanvasReady = useWorkflowStore((state) => state.isCanvasReady)
  const reset = useWorkflowStore((state) => state.reset)
  const setNodes = useWorkflowStore((state) => state.setNodes)
  const setEdges = useWorkflowStore((state) => state.setEdges)
  const requestFitView = useWorkflowStore((state) => state.requestFitView)
  const rememberView = useWorkflowStore((state) => state.rememberView)
  const editingTestId = useWorkflowStore((state) => state.editingTestId)
  const editingTestName = useWorkflowStore((state) => state.editingTestName)
  const setVariables = useWorkflowStore((state) => state.setVariables)
  const workflowVariables = useWorkflowStore((state) => state.variables)
  const setNamespaceVariables = useWorkflowStore((state) => state.setNamespaceVariables)
  const functionViewOpen = useWorkflowStore((state) => state.functionViewMode !== null)
  // The open View owns the canvas even on a plain /workbench after a page trip.
  const viewOwnsCanvas = functionViewOpen || Boolean(searchParams.get('viewFunction'))

  // Draft persistence
  const { draft, saveDraft, clearDraft } = useDraftPersistence()

  const { blockPage, clearPageBlock } = usePageBlock()

  // The re-sync reports under this fixed owner; the canvas lifecycle bounds it.
  useEffect(() => {
    const { registerOwner, retireOwner } = usePageBlockStore.getState()
    registerOwner(SAVE_RESYNC_OWNER)
    return () => retireOwner(SAVE_RESYNC_OWNER)
  }, [])

  // Deleted test detection. The store outlives this canvas, so the dialog is
  // dropped when the canvas goes rather than being raised again on the next mount.
  const deletedTestInfo = useDeletedTestStore((state) => state.info)
  useEffect(() => () => useDeletedTestStore.getState().clear(), [])

  // An answer for a canvas that is gone, or for a test it no longer shows, is dropped.
  const activeRef = useRef(true)
  useEffect(() => {
    activeRef.current = true
    return () => { activeRef.current = false }
  }, [])
  // The tab's last role stands until this mount knows its own.
  const watchingRef = useRef(useWorkbenchSessionStore.getState().isWatching)
  useEffect(() => {
    if (!isRoleKnown && !browsingAway) return
    watchingRef.current = isMirroring && !browsingAway
    // A watching tab only mirrors: no read of it raises the window of a deleted Test.
    useDeletedTestStore.getState().setWatching(watchingRef.current)
  }, [isMirroring, browsingAway, isRoleKnown])

  // Every refresh of the open test's suites: a failed read blocks with a retry; a test gone from storage raises the dialog, except in a watching tab.
  const refreshTestSuites = useCallback(
    (testId: string) => {
      const superseded = () => !activeRef.current || useWorkflowStore.getState().editingTestId !== testId
      startBlockingRead(
        {
          label: SUITES_LABEL,
          canceled: superseded,
          run: async () => {
            const details = await fetchTest(testId).catch((err: unknown) => {
              if (superseded() || !isTestNotFound(err)) throw err
              // A watching tab only mirrors: a watched test that is gone has no suites, and no dialog.
              if (watchingRef.current) return NO_SUITES
              useDeletedTestStore.getState().raise({ testId, testName: useWorkflowStore.getState().editingTestName })
              return null
            })
            if (superseded()) return
            if (details) applyTestSuites(details, setNamespaceVariables)
            clearPageBlock(SUITES_LABEL)
          },
        },
        blockPage,
      )
    },
    [setNamespaceVariables, blockPage, clearPageBlock],
  )

  // Load test hook (handles API calls, validation, variable reconciliation)
  const { isLoadingTest, isTestInPlace, loadTest, newerSavedVersion, restoreDraftEdits, keepSavedVersion } = useLoadTest(
    clearDraft,
    setValidationErrors,
    setValidationFatal,
    setValidationMode,
    setShowValidationErrorDialog,
  )

  // Track if we've restored draft on mount
  const hasRestoredDraft = useRef(false)
  const [isDraftSettled, setIsDraftSettled] = useState(false)
  const hasRestoredPersistedTest = useRef(false)
  // Tracks the last recoveredTestId we loaded from. A ref-based marker lets
  // the session-recovery effect re-fire when the viewer follows a
  // sequential suite/regression to the next child test, without
  // re-loading the same test on unrelated re-renders.
  const lastLoadedRecoveredTestId = useRef<string | null>(null)
  const hasExplicitEditTestRequest = useRef(false)
  const hasInitialFitView = useRef(false)
  // The Test of the address this canvas already opened, or asked about.
  const handledEditTest = useRef<string | null>(null)
  // The persisted Test whose unsaved edits were brought back before the question about another one.
  const broughtBack = useRef<string | null>(null)

  // Pending test to load after save/discard dialog
  const [pendingEditTestId, setPendingEditTestId] = useState<string | null>(null)

  // Restore persisted test on page refresh
  useEffect(() => {
    if (hasRestoredPersistedTest.current) return
    if (hasExplicitEditTestRequest.current) return
    const editTestId = searchParams.get('editTest')
    if (editTestId) return
    // Library-View owns the canvas; never restore a persisted Test over it.
    if (searchParams.get('viewFunction')) return
    // A New Test visit starts blank; never reopen the Test that was open before it.
    if (searchParams.get('newTest') === 'true') return
    if (editingTestId && nodes.length === 0) {
      hasRestoredPersistedTest.current = true
      loadTest(editingTestId).catch(alreadyReported)
      // Nobody asked for this load, so a mirrored frame ends it (REQ-5.2.7.15).
      useWorkflowStore.setState({ restoringTest: true })
    }
  }, [editingTestId, nodes.length, searchParams, loadTest])

  // Runs once per recovered Test, so a viewer follows a Suite or Regression run from one Test to the next.
  useEffect(
    function loadTestFromSessionRecovery() {
      if (!recoveredTestId) return
      if (!isTrackedRun && TERMINAL_WORKBENCH_STATUSES.has(workbenchStatus)) return
      if (recoveredTestId === editingTestId) {
        // Its load came from the address or the last visit; the run's next Test is told from it.
        lastLoadedRecoveredTestId.current = recoveredTestId
        return
      }
      if (recoveredTestId === lastLoadedRecoveredTestId.current) return
      // An address still to be opened goes first; one that names the open Test moves on with the run.
      const editTestId = searchParams.get('editTest')
      if (editTestId && editTestId !== editingTestId) return
      // Library-View owns the canvas; never restore a recovered Test over it.
      if (searchParams.get('viewFunction')) return
      const isNextTest = followsRun && lastLoadedRecoveredTestId.current !== null
      lastLoadedRecoveredTestId.current = recoveredTestId
      if (isNextTest) {
        loadTest(recoveredTestId, { blockLabel: NEXT_TEST_LABEL, blockNotFound: true }).catch(alreadyReported)
        return
      }
      // Session recovery is a background restore the user did not ask for.
      // If the referenced test was deleted (404), fall through to Draft
      // Workflow silently instead of opening the deleted-test modal.
      loadTest(recoveredTestId, { silentNotFound: true }).catch(alreadyReported)
    },
    [recoveredTestId, editingTestId, searchParams, loadTest, workbenchStatus, followsRun, isTrackedRun]
  )

  // Opens the Test the address names, once per address, after the question about unsaved work.
  const location = useLocation()
  const filledIn = useIsFilledIn()
  useEffect(() => {
    const editTestId = searchParams.get('editTest')
    if (!editTestId) {
      handledEditTest.current = null
      return
    }
    hasExplicitEditTestRequest.current = true
    if (filledIn) {
      handledEditTest.current = editTestId
      return
    }
    if (!isSessionRecoveryComplete || handledEditTest.current === editTestId) return

    const canvasEmpty = nodes.length === 0
    if (editTestId === editingTestId) {
      handledEditTest.current = editTestId
      // A reload of the open Test: its unsaved edits come back with no question.
      if (needsReload(editTestId, canvasEmpty, recoveredTestId, workbenchStatus)) {
        loadTest(editTestId).catch(alreadyReported)
      }
      return
    }

    // Its saved Blocks are on the canvas before its unsaved edits, so only the end of the load can ask.
    if (broughtBack.current !== null && isLoadingTest) return
    // Unsaved edits a reload left in the draft of the open Test come back first, so the question is about them.
    if (!isMirroring && canvasEmpty && broughtBack.current !== editingTestId && hasDraftEdits(editingTestId)) {
      broughtBack.current = editingTestId
      loadTest(editingTestId).catch(alreadyReported)
      return
    }
    if (newerSavedVersion) return
    broughtBack.current = null
    handledEditTest.current = editTestId

    // Dirty config sheets gate the switch too: never discard unsaved
    // sheet edits silently. A mirroring tab is showing the holder's draft
    // rather than its own work, so it has nothing to save or discard.
    // A run of the very Test that opens goes on with it.
    const runGoesAlong = recoveredTestId === editTestId
    const leavesRun = leavesRunBehind(workbenchStatus, runGoesAlong)
    if (!isMirroring && (isDirty || draft?.isDirty || leavesRun || hasDirtySheets)) {
      setPendingEditTestId(editTestId)
      setShowSwitchTestDialog(true)
      return
    }

    if (!runGoesAlong) onCanvasLeft?.()
    // What the session holds now was passed over for this Test; only a later Test of it opens by itself.
    lastLoadedRecoveredTestId.current = recoveredTestId
    loadTest(editTestId).catch(alreadyReported)
  }, [
    searchParams, filledIn, editingTestId, nodes.length, isDirty, hasDirtySheets, draft, loadTest, isLoadingTest,
    newerSavedVersion, workbenchStatus, recoveredTestId, isSessionRecoveryComplete, isMirroring, onCanvasLeft,
  ])

  // Validate that the currently editing test still exists on the backend.
  // Fires on every route activation (location.key changes on each navigation,
  // even to the same path). Reads editingTestId from store (not dependency array)
  // so Restore doesn't trigger re-validation.
  // Only a mount over a canvas still holding the open Test reads its suites here, in a watching tab too; loadTest owns the rest.
  const hasHandledInitialLocation = useRef(false)
  const mountedEditTestId = useRef(searchParams.get('editTest'))

  useEffect(() => {
    if (deletedTestInfo) return
    const { editingTestId: currentTestId, nodes: canvasNodes } = useWorkflowStore.getState()
    if (!hasHandledInitialLocation.current) {
      hasHandledInitialLocation.current = true
      const opensAnotherTest = mountedEditTestId.current !== null && mountedEditTestId.current !== currentTestId
      if (canvasNodes.length === 0 || opensAnotherTest) return
    } else if (new URLSearchParams(location.search).has('editTest')) {
      // The address opens its Test, or was filled in with the open one.
      return
    }
    if (!currentTestId) return

    // Refresh suite + regression namespace variables in place on workbench
    // route re-entry. Do NOT touch nodes/edges/variables - the user may
    // have unsaved canvas work, and ``loadTest`` is the only path that
    // rebuilds the canvas. This keeps expression-field autocomplete fresh
    // when the user navigates away (e.g. to the regression detail page,
    // edits vars, saves, and comes back) without a page refresh.
    refreshTestSuites(currentTestId)
  }, [location.key, location.search, deletedTestInfo, refreshTestSuites])

  // A mirrored frame that switches the shown test brings that test's suites, as opening it does.
  const shownTestIdRef = useRef(editingTestId)
  useEffect(() => {
    const previous = shownTestIdRef.current
    shownTestIdRef.current = editingTestId
    if (!isMirroring || browsingAway || editingTestId === previous) return
    if (editingTestId === null) {
      applyTestSuites({}, setNamespaceVariables)
      clearPageBlock(SUITES_LABEL)
      return
    }
    refreshTestSuites(editingTestId)
  }, [editingTestId, isMirroring, browsingAway, setNamespaceVariables, clearPageBlock, refreshTestSuites])

  // Load system namespace variables on mount (always - needed for expression autocomplete)
  const systemVariablesSink = useMemo<SystemVariablesSink>(
    () => ({
      store: (systemVars) => {
        // A genuinely empty read leaves the stored entries alone.
        if (Object.keys(systemVars).length === 0) return
        setNamespaceVariables(
          'system',
          convertSystemVariables(
            systemVars as Record<string, { type: string; value: unknown; secret?: boolean }>,
          ),
        )
      },
      block: blockPage,
      clear: clearPageBlock,
    }),
    [setNamespaceVariables, blockPage, clearPageBlock],
  )

  useEffect(() => {
    let canceled = false
    Promise.allSettled([fetchSystemVariables()]).then(([result]) => {
      if (canceled) return
      applySystemVariablesResult(result, systemVariablesSink)
    }, alreadyReported)
    return () => { canceled = true }
  }, [systemVariablesSink])

  // Listen for suite variable changes from suite detail page
  useEffect(() => {
    function onSuiteVarsChanged(e: Event) {
      const { testIds, variables } = (e as CustomEvent).detail as {
        testIds: string[]
        variables: Array<{ name: string; type: string }>
      }
      const currentTestId = useWorkflowStore.getState().editingTestId
      if (!currentTestId || !testIds.includes(currentTestId)) return

      // The save's list replaces the names, so a removed or renamed name goes
      setNamespaceVariables('suite', variables)
    }
    globalThis.addEventListener('suite-variables-changed', onSuiteVarsChanged)
    return () => globalThis.removeEventListener('suite-variables-changed', onSuiteVarsChanged)
  }, [])

  // Listen for regression variable changes from regression detail page
  useEffect(() => {
    function onRegressionVarsChanged(e: Event) {
      const { suiteIds, variables } = (e as CustomEvent).detail as {
        suiteIds: string[]
        variables: Array<{ name: string; type: string }>
      }
      // Only apply when the editing test actually belongs to the regression
      // that fired the event - otherwise we would clobber an unrelated test's
      // regression namespace with another regression's declarations.
      const editingSuiteIds = useWorkflowStore.getState().editingTestSuiteIds
      const editingSet = new Set(editingSuiteIds)
      if (!suiteIds.some((id) => editingSet.has(id))) return

      setNamespaceVariables('regression', variables)
    }
    globalThis.addEventListener('regression-variables-changed', onRegressionVarsChanged)
    return () => globalThis.removeEventListener('regression-variables-changed', onRegressionVarsChanged)
  }, [])

  // Check for ?newTest=true on mount. Resets the workflow store and
  // clears any persisted draft so the user lands on a genuinely blank
  // canvas. The name-prompt dialog is owned by the tests-list handler
  // that navigates here with this param; a direct URL visit lands on
  // the clean canvas without popping a dialog, so Playwright visual
  // tests that use `/tests/new` as a clean-canvas entry don't get
  // blocked by an overlay they didn't expect.
  useEffect(() => {
    const newTest = searchParams.get('newTest')
    if (newTest === 'true') {
      const newParams = new URLSearchParams(searchParams)
      newParams.delete('newTest')
      setSearchParams(newParams, { replace: true })
      // Unsaved work goes through the switch dialog, whose Discard or Save leaves a blank canvas.
      if (!isMirroring && (isDirty || hasDirtySheets || workbenchStatus !== 'idle')) {
        setPendingEditTestId(null)
        setShowSwitchTestDialog(true)
        return
      }
      onCanvasLeft?.()
      reset()
      clearDraft()
      // The blank canvas is final: a later render must not restore the old draft or Test.
      hasRestoredDraft.current = true
      setIsDraftSettled(true)
      hasRestoredPersistedTest.current = true
      requestFitView({ padding: CANVAS_FIT_PADDING, duration: 0 })
      setIsNewTestMode(true)
    }
  }, [searchParams, setSearchParams, reset, clearDraft, requestFitView, isMirroring, isDirty, hasDirtySheets, workbenchStatus, onCanvasLeft])

  // Restore draft state on mount. The guard ref is per-mount but the store is
  // module-scoped and outlives the component, so restore must be idempotent
  // against a store that already holds these variables: every setter here
  // replaces rather than appends.
  // Recovery found a live run: the running test's load owns the reveal (REQ-3.1.1.12.4).
  const recoveryLoadsTest = recoveredTestId !== null && !TERMINAL_WORKBENCH_STATUSES.has(workbenchStatus)

  // The question about another Test is about the draft, so the draft is on the canvas behind it.
  const opensEditTest = Boolean(searchParams.get('editTest')) && pendingEditTestId === null

  useEffect(() => {
    if (hasRestoredDraft.current) return
    if (!isSessionRecoveryComplete || recoveryLoadsTest) return
    if (opensEditTest || editingTestId || isLoadingTest) return
    // Library-View owns the canvas; never restore a Test draft over it.
    if (viewOwnsCanvas) return
    // A New Test visit starts blank; never restore the old draft over it.
    if (searchParams.get('newTest') === 'true') return
    hasRestoredDraft.current = true
    setIsDraftSettled(true)
    // A mirrored canvas is the holder's work, and this tab's once the mirror ends: never restore over it.
    if (isMirroring) return
    if (!draft) return

    if (draft.nodes?.length) setNodes(canvasLocalFunctionBodies(draft.nodes) as Parameters<typeof setNodes>[0])
    if (draft.edges?.length) setEdges(draft.edges as Parameters<typeof setEdges>[0])
    // The stored view goes into the view memory first, so the fit brings it back (REQ-3.1.1.12.2).
    if (draft.viewport) rememberView(draft.viewport)
    requestFitView({ padding: CANVAS_FIT_PADDING, duration: 0 })
    if (draft.variables?.length) setVariables(draft.variables as Parameters<typeof setVariables>[0])
    // A restored draft carries the variable types its Blocks declared when it was
    // written, so a Block whose output type has since changed needs the same repair
    // the load path runs.
    reconcileOutputBindingVariables(setVariables)
  }, [draft, setNodes, setEdges, rememberView, requestFitView, setVariables, searchParams, opensEditTest, editingTestId, isLoadingTest, isMirroring, viewOwnsCanvas, isSessionRecoveryComplete, recoveryLoadsTest])

  const awaitsDraft = draft !== null && !isDraftSettled && !editingTestId && !viewOwnsCanvas

  // The holder's frame put the running Test on this hidden canvas already, so no load comes to reveal it.
  const mirrorHoldsRunTest = isMirroring && !isCanvasReady && nodes.length > 0 && editingTestId === recoveredTestId

  // Initial fitView for fresh canvas
  useEffect(() => {
    if (hasInitialFitView.current) return
    if (!isSessionRecoveryComplete) return
    // A fit the watched run asked for reveals the canvas itself (RUNM-11).
    if (recoveryLoadsTest && (!mirrorHoldsRunTest || useWorkflowStore.getState().fitViewRequested)) return
    // A mirrored canvas is the holder's work: no load or draft of this tab reveals it.
    if (!isMirroring && (editingTestId || draft)) {
      // Shown already: a fit asked for once the tab watches would replace the one its run asks for (RUNM-11).
      if (isCanvasReady) hasInitialFitView.current = true
      return
    }
    if (searchParams.get('editTest') || isLoadingTest) return
    // Library-View drives its own fitView through the drill machinery.
    if (viewOwnsCanvas) return
    hasInitialFitView.current = true
    requestFitView({ padding: CANVAS_FIT_PADDING, duration: 0 })
  }, [searchParams, editingTestId, isLoadingTest, draft, requestFitView, viewOwnsCanvas, isSessionRecoveryComplete, recoveryLoadsTest, mirrorHoldsRunTest, isMirroring, isCanvasReady])

  // The saved test whose edits this tab last wrote a draft for.
  const dirtyDraftTestId = useRef<string | null>(null)

  // Auto-save draft
  useEffect(() => {
    // Library-View owns the canvas; never auto-save it as a Test draft.
    if (viewOwnsCanvas) return
    // A mirrored holder stream is not this viewer's work; never leak it into the draft.
    if (isMirroring) return
    if (editingTestId) {
      // A saved test keeps a draft only of unsaved edits, so a refresh brings them back (REQ-5.2.1.22).
      if (!isDirty) {
        // Undo back to the saved state leaves no edits to bring back.
        if (dirtyDraftTestId.current === editingTestId) clearTestDraft(editingTestId)
        dirtyDraftTestId.current = null
        return
      }
      dirtyDraftTestId.current = editingTestId
      saveDraft({
        nodes: sanitizeNodesForDraft(nodes as WorkflowNode[]),
        edges: sanitizeEdgesForSave(edges as WorkflowEdge[]),
        viewport,
        testId: editingTestId,
        testName: editingTestName,
        isDirty,
        variables: workflowVariables,
      })
      return
    }
    if (nodes.length > 0 || edges.length > 0 || isDirty || workflowVariables.length > 0) {
      saveDraft({
        nodes: sanitizeNodesForDraft(nodes as WorkflowNode[]),
        edges: sanitizeEdgesForSave(edges as WorkflowEdge[]),
        viewport,
        testId: null,
        testName: null,
        isDirty,
        variables: workflowVariables,
      })
    }
  }, [nodes, edges, viewport, isDirty, isMirroring, saveDraft, editingTestId, editingTestName, workflowVariables, viewOwnsCanvas])

  return {
    draft,
    saveDraft,
    clearDraft,
    isLoadingTest,
    isCanvasInPlace: isTestInPlace && !awaitsDraft,
    pendingEditTestId,
    setPendingEditTestId,
    loadTest,
    newerSavedVersion,
    restoreDraftEdits,
    keepSavedVersion,
  }
}
