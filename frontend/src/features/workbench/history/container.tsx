/**
 * HistoryWorkbench - container for `/executions/history/:runId`.
 *
 * Fetches the painted-snapshot payload for a completed test, seeds a
 * scoped `workflow-store` instance from it (no persistence; isolated
 * from the live workbench so opening history cannot disturb a live run
 * in another tab), and renders the shared `WorkbenchShell` with the
 * history-mode wrapper components.
 */

import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { WorkflowCanvas } from '@/features/workbench/common/canvas/workflow-canvas'
import { CanvasLoadingOverlay } from '@/features/workbench/common/canvas/chrome/canvas-loading-overlay'
import { WorkbenchShell } from '@/features/workbench/common/shell'
import {
  WorkflowStoreProvider,
  createWorkflowStore,
  type EdgeType,
  type NodeType,
} from '@/features/workbench/stores/workflow-store'
import {
  HistoricalBlockStatesProvider,
  buildHistoricalBlockStates,
} from '@/features/workbench/common/canvas/historical-block-states-context'
import { HistoricalBreadcrumbProvider } from '@/features/workbench/hooks/use-breadcrumb-context'
import { fetchTest } from '@/features/tests/api/crud'
import { OpenInWorkbenchDialogs } from '@/features/tests/components/open-in-workbench-dialogs'
import { useOpenInWorkbench } from '@/features/tests/hooks/use-open-in-workbench'
import { deletedLine, GoneEntityDialog } from '@/components/shared/dialogs/no-longer-available-dialog'
import { useToast } from '@/components/ui/toast'
import { toFailureDetail } from '@/lib/failure-detail'
import { fetchExecution, getHistoricalTestRun } from '@/features/executions/api/executions'
import { canvasLocalFunctionBodies } from '@/features/workbench/lib/canonical-workflow'
import type { HistoricalTestCanvasResponse } from '@/features/executions/api/types'
import type { WorkflowStatus } from '@/features/workbench/common/canvas/canvas-action-bar/types'
import { HistoryActionBar } from './action-bar'
import { HistoryBreadcrumbBar } from './breadcrumb-bar'
import { HistoryPalette } from './palette'
import { HistoryConsole, buildLogEntries } from './console'
import {
  HistoryVariableManager,
  buildRuntimeValuesMap,
  buildVariablesFromDefinitions,
} from './variable-manager'
import { CANVAS_FIT_PADDING } from '@/features/workbench/common/canvas/workflow-canvas/use-canvas-fitview'

const TERMINAL_STATUSES: ReadonlySet<WorkflowStatus> = new Set([
  'passed',
  'failed',
  'stopped',
  'skipped',
])

function normalizeStatus(raw: string | null | undefined): WorkflowStatus {
  if (!raw) return 'idle'
  const lower = raw.toLowerCase() as WorkflowStatus
  return TERMINAL_STATUSES.has(lower) ||
    lower === 'running' ||
    lower === 'paused' ||
    lower === 'idle'
    ? lower
    : 'idle'
}

/** The name of the Test that ran, or of its execution once the Test is deleted. */
async function readRunName({ execution_id, test_id }: HistoricalTestCanvasResponse): Promise<string | null> {
  const [execution, test] = await Promise.allSettled([
    fetchExecution(execution_id),
    test_id ? fetchTest(test_id) : Promise.reject(new Error('No test')),
  ])
  if (execution.status === 'fulfilled' && execution.value.data.entity_type === 'test') return execution.value.data.name
  if (test.status === 'fulfilled') return test.value.name
  return execution.status === 'fulfilled' ? execution.value.data.name : null
}

export function HistoryWorkbench(): ReactNode {
  const { runId = '' } = useParams()
  const [data, setData] = useState<HistoricalTestCanvasResponse | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let canceled = false
    setData(null)
    setError(null)
    getHistoricalTestRun(runId)
      .then((resp) => {
        if (!canceled) setData(resp)
      })
      .catch((err: unknown) => {
        if (canceled) return
        setError(err instanceof Error ? err.message : 'Failed to load')
      })
    return () => {
      canceled = true
    }
  }, [runId])

  if (error) {
    return (
      <div
        data-testid="execution-test-canvas-error"
        className="flex h-full items-center justify-center p-6 text-sm text-destructive"
      >
        {error}
      </div>
    )
  }

  if (!data) {
    return (
      <div
        data-testid="execution-test-canvas-loading"
        className="flex h-full items-center justify-center p-6 text-sm text-muted-foreground"
      >
        Loading test canvas…
      </div>
    )
  }

  return <PastRun data={data} />
}

/** The painted run and what opens its Test, which stands outside the painted canvas to read the live one. */
function PastRun({ data }: Readonly<{ data: HistoricalTestCanvasResponse }>) {
  const { error: toastError } = useToast()
  const { openTest, dialogs } = useOpenInWorkbench()
  const [deletedTest, setDeletedTest] = useState<string | null>(null)

  const handleOpen = () => {
    const { test_id: testId, test_name: testName } = data
    if (testId === null) {
      setDeletedTest(testName)
      return
    }
    fetchTest(testId)
      .then(() => openTest(testId))
      .catch((err: unknown) => {
        const failure = toFailureDetail(err)
        if (failure.status === 404) setDeletedTest(testName)
        else toastError(failure.message, 'Test Not Opened')
      })
  }

  return (
    <>
      <HistoryCanvasContent data={data} status={normalizeStatus(data.status)} onOpenInWorkbench={handleOpen} />
      <OpenInWorkbenchDialogs {...dialogs} />
      <GoneEntityDialog
        line={deletedTest === null ? null : deletedLine('Test', deletedTest)}
        buttonLabel="OK"
        onClose={() => setDeletedTest(null)}
      />
    </>
  )
}

function HistoryCanvasContent({
  data,
  status,
  onOpenInWorkbench,
}: Readonly<{
  data: HistoricalTestCanvasResponse
  status: WorkflowStatus
  onOpenInWorkbench: () => void
}>) {
  const navigate = useNavigate()
  const store = useMemo(() => {
    const nodes = canvasLocalFunctionBodies(data.workflow?.nodes ?? []) as unknown as NodeType[]
    const edges = (data.workflow?.edges ?? []) as unknown as EdgeType[]
    const s = createWorkflowStore({
      initialSnapshot: { nodes, edges },
      persistKey: null,
    })
    // Match the live Workbench's load-test behavior: keep the canvas
    // hidden behind the loading overlay, request a fit-view pass, and
    // let `useCanvasFitView` flip `isCanvasReady` to true only AFTER
    // React Flow has fit the snapshot. That way the user never sees
    // an unfitted frame.
    s.getState().requestFitView({ padding: CANVAS_FIT_PADDING, duration: 0 })
    return s
  }, [data])

  const isCanvasReady = useSyncExternalStore(
    (listener) => store.subscribe(listener),
    () => store.getState().isCanvasReady,
  )

  const blockStates = useMemo(
    () => buildHistoricalBlockStates(data.block_states ?? {}),
    [data.block_states],
  )

  const variables = useMemo(
    () =>
      buildVariablesFromDefinitions(
        data.variable_definitions ?? {},
        data.variables ?? {},
        data.secret_variables ?? [],
      ),
    [data.variable_definitions, data.variables, data.secret_variables],
  )

  const runtimeValues = useMemo(
    () => buildRuntimeValuesMap(data.variables ?? {}),
    [data.variables],
  )

  const logEntries = useMemo(
    () => buildLogEntries(data.logs ?? []),
    [data.logs],
  )

  const reportHref = `/reports/${data.execution_id}`

  return (
    <WorkflowStoreProvider store={store}>
      <HistoricalBlockStatesProvider blockStates={blockStates} lanes={data.lanes_taken}>
        <HistoricalBreadcrumbProvider
          executionId={data.execution_id ?? null}
          runId={data.run_id ?? null}
          testName={null}
        >
        <div data-testid="canvas-page" className="flex h-full flex-col">
          <WorkbenchShell
            mode="history"
            actionBar={
              <HistoryActionBar
                environmentName={data.environment_name}
                reportHref={reportHref}
                onOpenReport={() => { void navigate(reportHref) }}
                onOpenInWorkbench={onOpenInWorkbench}
              />
            }
            breadcrumbBar={<HistoryBreadcrumbBar status={status} />}
            palette={<HistoryPalette />}
            canvas={
              <>
                <WorkflowCanvas executionStatus={status} readOnly />
                <CanvasLoadingOverlay isReady={isCanvasReady} message="Loading test canvas…" />
              </>
            }
            renderConsole={(slot) => <HistoryConsole entries={logEntries} name={() => readRunName(data)} {...slot} />}
            renderVariableManager={(slot) => (
              <HistoryVariableManager
                variables={variables}
                runtimeValues={runtimeValues}
                {...slot}
              />
            )}
          />
        </div>
        </HistoricalBreadcrumbProvider>
      </HistoricalBlockStatesProvider>
    </WorkflowStoreProvider>
  )
}
