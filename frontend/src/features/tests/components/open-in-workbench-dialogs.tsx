/** The questions of useOpenInWorkbench: what may go from the open canvas, or the run that has to stop first. */

import type { ReactNode } from 'react'
import { SwitchTestConfirmDialog } from '@/features/workbench/common/canvas/dialogs/switch-test-dialog'
import { deriveSwitchEntity } from '@/features/workbench/common/canvas/dialogs/switch-entity'
import { useTestDataActivity } from '@/features/workbench/common/testdata/use-testdata-activity'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { useFailureToast } from '@/hooks/use-failure-toast'
import type { OpenInWorkbenchDialogsState } from '@/features/tests/hooks/use-open-in-workbench'

export function OpenInWorkbenchDialogs(props: Readonly<OpenInWorkbenchDialogsState>): ReactNode {
  // A void-typed prop cannot carry a rejection, so it is reported here instead.
  const { run } = useFailureToast('Something Went Wrong')
  // Live, so the question follows a save that lands while it is open.
  const isDirty = useWorkflowStore((state) => state.isDirty)
  const functionViewMode = useWorkflowStore((state) => state.functionViewMode)
  const editingTestName = useWorkflowStore((state) => state.editingTestName)
  const editingTestId = useWorkflowStore((state) => state.editingTestId)
  // Files still arriving into the open Test, as the Workbench reads them (TDATA-14).
  const uploadCount = useTestDataActivity(editingTestId).uploads
  const openEntity = deriveSwitchEntity(functionViewMode, editingTestName)
  const shared = {
    sessionArtifactCount: props.fileCount,
    uploadCount,
    mode: props.pendingTestId ? ('switch' as const) : ('create' as const),
  }

  return (
    <>
      <SwitchTestConfirmDialog
        {...shared}
        isOpen={props.switchOpen}
        entityKind={openEntity.entityKind}
        currentTestName={openEntity.currentName}
        onViewPendingWorkflow={props.onViewPending}
        onSaveAndSwitch={run(props.onSaveAndSwitch)}
        onDiscardAndSwitch={run(props.onDiscardAndSwitch)}
        isSaving={props.isSaving}
        isDirty={isDirty}
        executionActive={props.executionActive}
      />
      <SwitchTestConfirmDialog
        {...shared}
        isOpen={props.runningSession !== null}
        isRunning
        currentTestName={props.runningSession?.testName ?? null}
        onCancel={props.onCancelRunning}
        onViewPendingWorkflow={props.onGoToRunning}
      />
    </>
  )
}
