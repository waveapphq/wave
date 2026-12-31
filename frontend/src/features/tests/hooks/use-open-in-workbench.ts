/** Opens a Test in the Workbench from another page, after asking what may go there (REQ-5.2.1.40). */

import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { workbenchApi, type WorkbenchSessionResponse } from '@/features/workbench/api/workbench'
import { closeCanvas } from '@/features/workbench/lib/clear-session'
import { publishThen } from '@/features/workbench/lib/publish-then'
import { saveOpenTest } from '@/features/workbench/live/save-utils'
import { clearTestDraft } from '@/features/workbench/hooks/use-draft-persistence'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { useToast } from '@/components/ui/toast'
import { alreadyReported } from '@/lib/already-reported'
import { toFailureDetail } from '@/lib/failure-detail'

/** Opens the New Test window once the Tests page shows. */
export const NEW_TEST = { newTest: true }

/** The session reads decide whether a gesture is safe; without them nothing starts. */
export const SESSION_READ_FAILED = 'Could not read the workbench session'

/** The files a switch would delete; those of a tracked run stay with its execution. */
export async function countSwitchFiles(session: WorkbenchSessionResponse | null): Promise<number> {
  if (!session || session.execution_id || session.parent_execution_id) return 0
  return (await workbenchApi.listSessionArtifacts()).items.length
}

export interface OpenInWorkbenchDialogsState {
  switchOpen: boolean
  /** A finished run is the reason, not unsaved work alone. */
  executionActive: boolean
  fileCount: number
  /** Null while the question is asked for a new Test. */
  pendingTestId: string | null
  isSaving: boolean
  /** The run that has to stop first. */
  runningSession: { testName: string | null } | null
  onViewPending: () => void
  onSaveAndSwitch: () => Promise<void>
  onDiscardAndSwitch: () => Promise<void>
  onCancelRunning: () => void
  onGoToRunning: () => void
}

/** `onNewTest` opens the New Test window in place; any other page goes to the Tests list for it. */
export function useOpenInWorkbench({ onNewTest }: Readonly<{ onNewTest?: () => void }> = {}) {
  const navigate = useNavigate()
  const { error: toastError } = useToast()
  const [switchOpen, setSwitchOpen] = useState(false)
  const [executionActive, setExecutionActive] = useState(false)
  const [fileCount, setFileCount] = useState(0)
  const [pendingTestId, setPendingTestId] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [runningSession, setRunningSession] = useState<{ testName: string | null } | null>(null)

  const askThenOpen = useCallback(
    async (testId: string): Promise<void> => {
      const { isDirty, editingTestId } = useWorkflowStore.getState()
      if (testId !== editingTestId) {
        const session = await workbenchApi.getCurrentSession()
        if (session && (session.status === 'running' || session.status === 'paused')) {
          setRunningSession({ testName: session.test_name ?? null })
          return
        }
        // Unsaved work, or a finished run whose result the switch would drop.
        if (isDirty || session) {
          setPendingTestId(testId)
          setExecutionActive(session !== null)
          setFileCount(await countSwitchFiles(session))
          setSwitchOpen(true)
          return
        }
      }
      void navigate(`/workbench?editTest=${testId}`)
    },
    [navigate],
  )

  const openTest = useCallback(
    (testId: string): void => {
      askThenOpen(testId).catch((err: unknown) => {
        toastError(`${SESSION_READ_FAILED}: ${toFailureDetail(err).message}`, 'Test Not Opened')
      })
    },
    [askThenOpen, toastError],
  )

  const showOpenCanvas = () => {
    // A Function View keeps its ?viewFunction param, which the read-only guards depend on.
    const fvm = useWorkflowStore.getState().functionViewMode
    void navigate(fvm ? `/workbench?viewFunction=${fvm.functionId}&version=${fvm.version}` : '/workbench')
  }

  const closeQuestion = () => {
    setSwitchOpen(false)
    setPendingTestId(null)
  }

  const goOn = (newTest: () => void) => {
    if (pendingTestId) void navigate(`/workbench?editTest=${pendingTestId}`)
    else newTest()
  }
  const goToNewTest = () => {
    void navigate('/tests', { state: NEW_TEST })
  }

  /** The Function is published in the Workbench, whose publish window shows its Blocks and versions (VIEW-10). */
  const publishAndSwitch = () => {
    closeQuestion()
    const openNext = async (): Promise<void> => {
      if (!(await closeCanvas(toastError))) return
      useWorkflowStore.getState().reset()
      goOn(goToNewTest)
    }
    publishThen(openNext).catch(alreadyReported)
    showOpenCanvas()
  }

  // The session is cleared first, else the Workbench would restore it and ask again.
  const leaveCanvas = async (dropDraft: boolean): Promise<void> => {
    if (!(await closeCanvas(toastError))) return
    const { editingTestId, reset } = useWorkflowStore.getState()
    if (dropDraft && editingTestId) clearTestDraft(editingTestId)
    reset()
    closeQuestion()
    goOn(onNewTest ?? goToNewTest)
  }

  const saveAndSwitch = async (): Promise<void> => {
    const { functionViewMode, editingTestId, editingTestName } = useWorkflowStore.getState()
    if (functionViewMode) {
      publishAndSwitch()
      return
    }
    setIsSaving(true)
    try {
      if (editingTestId && editingTestName) await saveOpenTest(editingTestId, editingTestName)
      await leaveCanvas(false)
    } catch (err) {
      console.error('Failed to save before switching the test:', err)
      toastError(toFailureDetail(err).message, 'Save Failed')
    } finally {
      setIsSaving(false)
    }
  }

  const dialogs: OpenInWorkbenchDialogsState = {
    switchOpen,
    executionActive,
    fileCount,
    pendingTestId,
    isSaving,
    runningSession,
    onViewPending: () => {
      closeQuestion()
      showOpenCanvas()
    },
    onSaveAndSwitch: saveAndSwitch,
    onDiscardAndSwitch: () => leaveCanvas(true),
    onCancelRunning: () => setRunningSession(null),
    onGoToRunning: () => {
      setRunningSession(null)
      void navigate('/workbench')
    },
  }

  return {
    openTest,
    dialogs,
    setSwitchOpen,
    setExecutionActive,
    setFileCount,
    setRunningSession,
  }
}
