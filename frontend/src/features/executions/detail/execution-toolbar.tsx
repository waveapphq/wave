/**
 * ExecutionToolbar
 *
 * State-switched action bar for the Execution Detail view.
 *
 * Running state:
 *   - Stop (split: Immediate | With Finalization) + confirmation dialog
 *   - View Running -> /workbench, follows the run (a running Test shows no Report)
 *   - Export       -> opens the shared export dialog (mounted by the page)
 *
 * Terminal state:
 *   - Re-run -> opens RunDialog prepopulated with original env + subset.
 *               For suites/regressions the RunDialog loads the same tests/
 *               suites structure the entity currently has, and pre-checks
 *               exactly the tests from the original execution's
 *               `selected_tests`. User can customize before confirming.
 *               An Environment that was deleted since is not picked.
 *   - Export
 *   - Delete -> confirmation dialog; on confirm calls deleteExecution
 */

import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Download, Eye, FileBarChart, Square, RotateCw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SplitButton } from '@/components/shared/split-button'
import { RunDialog, type StartFailure } from '@/components/shared/dialogs/run-dialog'
import { RunWindowGoneDialog, useRunWindowGone } from '@/components/shared/dialogs/no-longer-available-dialog'
import { useEnvironments } from '@/hooks/use-environments'
import { useFailureToast } from '@/hooks/use-failure-toast'
import { useReplaceFilesGuard } from '@/features/workbench/hooks/use-replace-files-guard'
import { ReplaceFilesDialog } from '@/features/workbench/common/canvas/dialogs/replace-files-dialog'
import { useEnvironmentSelect } from '@/hooks/use-environment-select'
import {
  checkExecution,
  startExecution,
  stopExecution,
  deleteExecution,
} from '@/features/executions/api/executions'
import { StopConfirmationDialog, type StopMode } from '@/components/shared/dialogs/stop-confirmation-dialog'
import { isTerminalStatus } from '@/components/shared/tables/table-utils'
import { DeleteConfirmationDialog } from './delete-confirmation-dialog'
import { useSuiteRunDialog } from '@/features/suites/hooks/use-suite-run-dialog'
import { SuiteRunDialogView } from '@/features/suites/components/suite-run-dialog-view'
import { useRegressionRunDialog } from '@/features/regressions/hooks/use-regression-run-dialog'
import { RegressionRunDialogView } from '@/features/regressions/components/regression-run-dialog-view'
import { ConditionalTooltip } from '@/components/ui/tooltip'

export interface ExecutionToolbarExecution {
  id: string
  name: string
  entity_type: string
  entity_id: string
  environment_id: string
  status: string
  /**
   * For suite/regression executions, the subset the original run used.
   * Undefined when the original run used the full entity. Drives Re-run
   * dialog pre-population so the user starts from the same selection.
   */
  selected_tests?: string[] | Array<{ suite_id: string; test_id: string }>
  /** Regression duplicate-test map, used for the RunDialog's duplicate badge. */
  duplicate_tests?: Record<string, string[]>
}

export interface ExecutionToolbarProps {
  execution: ExecutionToolbarExecution
  onStopped?: () => void
  onDeleted?: () => void
  onExport?: () => void
}

export function ExecutionToolbar({
  execution,
  onStopped,
  onDeleted,
  onExport,
}: Readonly<ExecutionToolbarProps>) {
  const navigate = useNavigate()
  const [stopDialogOpen, setStopDialogOpen] = useState(false)
  const [stopMode, setStopMode] = useState<StopMode>('immediate')
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)

  // Test re-run stays as a simple env-only flow. Suite/regression re-run
  // uses the shared hooks so it loads the subset panel, renders duplicate
  // badges, and pre-populates from the original execution.
  const [testRerunOpen, setTestRerunOpen] = useState(false)
  // Renders only under a loaded execution, so the surface's primary is settled.
  const { environments, readLatest } = useEnvironments()

  const suiteRunDialog = useSuiteRunDialog({ environments, readLatest })
  const regressionRunDialog = useRegressionRunDialog({ environments, readLatest })
  const testRerunEnv = useEnvironmentSelect(environments)
  const testRerunGone = useRunWindowGone({
    entityType: 'test',
    ...testRerunEnv,
    readLatest,
    closeRunWindow: () => setTestRerunOpen(false),
  })
  const [testRerunStarting, setTestRerunStarting] = useState(false)

  const handleOpenStop = (mode: StopMode) => {
    setStopMode(mode)
    setStopDialogOpen(true)
  }

  // Every confirmation dialog closes before its write lands, so a rejection
  // has nowhere to show but a toast.
  const stopFailure = useFailureToast('Stop Failed')
  const deleteFailure = useFailureToast('Delete Failed')

  const handleConfirmStop = (mode: StopMode) => {
    setStopDialogOpen(false)
    stopExecution(execution.id, { mode })
      .then(() => {
        onStopped?.()
      })
      .catch(stopFailure.report)
  }

  const handleExport = () => {
    onExport?.()
  }

  const handleDelete = () => {
    setDeleteDialogOpen(false)
    deleteExecution(execution.id)
      .then(() => {
        onDeleted?.()
      })
      .catch(deleteFailure.report)
  }

  const handleOpenRerun = () => {
    if (execution.entity_type === 'suite') {
      const seedIds = Array.isArray(execution.selected_tests)
        ? (execution.selected_tests as string[])
        : null
      suiteRunDialog.openForSuite(execution.entity_id, execution.name, seedIds)
      suiteRunDialog.presetEnvironment(execution.environment_id)
    } else if (execution.entity_type === 'regression') {
      const seedPairs = Array.isArray(execution.selected_tests)
        ? (execution.selected_tests as Array<{ suite_id: string; test_id: string }>).map((p) => ({
            suiteId: p.suite_id,
            testId: p.test_id,
          }))
        : null
      regressionRunDialog.openForRegression(
        execution.entity_id,
        execution.name,
        seedPairs,
      )
      regressionRunDialog.presetEnvironment(execution.environment_id)
    } else {
      testRerunEnv.presetEnvironment(execution.environment_id)
      setTestRerunOpen(true)
    }
  }

  const { requestStart, dialog: filesDialog } = useReplaceFilesGuard()
  const handleTestRerun = (): Promise<StartFailure> => {
    // Run stays disabled until an Environment is picked.
    const environmentId = testRerunEnv.selectedEnvironmentId!
    const request = { type: execution.entity_type, id: execution.entity_id, environmentId }
    // REQ-5.2.7.10: a refused start keeps the window open as the user left it, and the window says why.
    const refused = (err: unknown): StartFailure => testRerunGone.onRefused(err, execution.name)
    const start = (): Promise<StartFailure> => {
      setTestRerunStarting(true)
      return startExecution(request)
        .then((started) => {
          // REQ-5.2.1.28: the started run's Environment goes to the top of Recent.
          testRerunEnv.recordRecent(environmentId)
          setTestRerunOpen(false)
          // Test runs stream live on the Workbench canvas.
          void navigate('/workbench', { state: { followRun: started.id } })
          return undefined
        })
        .catch(refused)
        .finally(() => setTestRerunStarting(false))
    }
    return requestStart(start, () => checkExecution(request), refused)
  }

  const terminal = isTerminalStatus(execution.status)

  return (
    <div className="flex items-center gap-2">
      {!terminal && (
        <>
          <SplitButton
            label="Stop"
            icon={<Square className="h-4 w-4" />}
            variant="destructive"
            onPrimaryClick={() => handleOpenStop('immediate')}
            options={[
              {
                id: 'immediate',
                label: 'Immediate Stop',
                onClick: () => handleOpenStop('immediate'),
              },
              {
                id: 'finalize',
                label: 'Stop with Finalization',
                onClick: () => handleOpenStop('finalize'),
              },
            ]}
          />
          <Button variant="outline" size="sm" asChild>
            <Link to="/workbench" state={{ followRun: execution.id }}>
              <Eye className="mr-1.5 h-4 w-4" />
              View Running
            </Link>
          </Button>
          {execution.entity_type !== 'test' && (
            <ConditionalTooltip content="Available when the execution finishes" disabled>
              <span className="inline-flex">
                <Button variant="outline" size="sm" data-testid="report-button" disabled>
                  <FileBarChart className="mr-1.5 h-4 w-4" />
                  Report
                </Button>
              </span>
            </ConditionalTooltip>
          )}
          <Button variant="outline" size="sm" onClick={handleExport}>
            <Download className="mr-1.5 h-4 w-4" />
            Export
          </Button>
        </>
      )}

      {terminal && (
        <>
          <Button
            variant="default"
            size="sm"
            onClick={handleOpenRerun}
          >
            <RotateCw className="mr-1.5 h-4 w-4" />
            Re-run
          </Button>
          <Button
            variant="outline"
            size="sm"
            data-testid="report-button"
            asChild
          >
            <Link to={`/reports/${execution.id}`}>
              <FileBarChart className="mr-1.5 h-4 w-4" />
              Report
            </Link>
          </Button>
          <Button variant="outline" size="sm" onClick={handleExport}>
            <Download className="mr-1.5 h-4 w-4" />
            Export
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setDeleteDialogOpen(true)}
          >
            <Trash2 className="mr-1.5 h-4 w-4" />
            Delete
          </Button>
        </>
      )}

      <StopConfirmationDialog
        open={stopDialogOpen}
        mode={stopMode}
        onCancel={() => setStopDialogOpen(false)}
        onConfirm={handleConfirmStop}
      />

      <DeleteConfirmationDialog
        open={deleteDialogOpen}
        executionName={execution.name}
        onCancel={() => setDeleteDialogOpen(false)}
        onConfirm={handleDelete}
      />

      <ReplaceFilesDialog {...filesDialog} />
      <RunWindowGoneDialog {...testRerunGone.dialog} />

      {testRerunOpen && execution.entity_type === 'test' && (
        <RunDialog
          open={testRerunOpen}
          onOpenChange={setTestRerunOpen}
          onOpened={readLatest}
          entityType="test"
          entityName={execution.name}
          entityId={execution.entity_id}
          environments={environments}
          recentEnvironments={testRerunEnv.recentEnvironments}
          selectedEnvironmentId={testRerunEnv.selectedEnvironmentId}
          onEnvironmentSelect={testRerunEnv.selectEnvironment}
          onRun={handleTestRerun}
          onCancel={() => setTestRerunOpen(false)}
          isRunning={testRerunStarting}
        />
      )}

      {execution.entity_type === 'suite' && (
        <SuiteRunDialogView hook={suiteRunDialog} />
      )}

      {execution.entity_type === 'regression' && (
        <RegressionRunDialogView hook={regressionRunDialog} />
      )}
    </div>
  )
}
