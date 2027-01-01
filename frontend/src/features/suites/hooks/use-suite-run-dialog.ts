/**
 * useSuiteRunDialog - shared state for the suite Run dialog.
 *
 * Used by the suite list container AND the suite detail page so both
 * surfaces open the same modal, own the same state, and follow the same
 * submit -> startExecution -> navigate flow.
 */

import { useCallback, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { fetchSuiteTests } from '@/features/suites/api/crud'
import { checkExecution, startExecution } from '@/features/executions/api/executions'
import { useEnvironmentSelect } from '@/hooks/use-environment-select'
import { useReplaceFilesGuard } from '@/features/workbench/hooks/use-replace-files-guard'
import { useToast } from '@/components/ui/toast'
import { toFailureDetail } from '@/lib/failure-detail'
import type { StartFailure } from '@/components/shared/dialogs/run-dialog'
import { useRunWindowGone } from '@/components/shared/dialogs/no-longer-available-dialog'
import type { MissingPicks } from '@/services/api-client/types'

interface RunTestRow {
  id: string
  name: string
  selected: boolean
}

interface UseSuiteRunDialogDeps {
  /** The surface's gated environments list; the dialog runs no environments read of its own. */
  environments: Array<{ id: string; name: string }>
  /** Reads that list again, each time the dialog opens. */
  readLatest: () => Promise<unknown>
  /** On the Suites page: reads its list again when the Suite is gone. */
  onBackToList?: () => void
}

function withoutMissing(rows: RunTestRow[], missing: MissingPicks): RunTestRow[] {
  const gone = new Set(missing.tests.map((t) => t.test_id))
  return rows.filter((row) => !gone.has(row.id))
}

export function useSuiteRunDialog({ environments, readLatest, onBackToList }: Readonly<UseSuiteRunDialogDeps>) {
  const navigate = useNavigate()
  const { error: toastError } = useToast()

  const { requestStart, dialog: filesDialog } = useReplaceFilesGuard()

  const [isOpen, setIsOpen] = useState(false)
  const [isStarting, setIsStarting] = useState(false)
  const [suiteToRun, setSuiteToRun] = useState<{ id: string; name: string } | null>(null)
  const [suiteTests, setSuiteTests] = useState<RunTestRow[]>([])
  const envSelect = useEnvironmentSelect(environments)

  const close = useCallback(() => {
    setIsOpen(false)
    setSuiteToRun(null)
    envSelect.selectEnvironment(null)
    setSuiteTests([])
  }, [envSelect])

  const { onRefused, showDeleted, dialog: goneDialog } = useRunWindowGone({
    entityType: 'suite',
    ...envSelect,
    readLatest,
    closeRunWindow: close,
    dropMissing: (missing) => setSuiteTests((prev) => withoutMissing(prev, missing)),
    onBackToList,
  })

  // The row actions that open this dialog cannot await, so the read carries its
  // own reporting catch and there is no outcome for a caller to wait on.
  const openForSuite = useCallback(
    (
      suiteId: string,
      suiteName: string,
      seedSelectedTestIds?: string[] | null,
    ): void => {
      envSelect.selectEnvironment(null)
      fetchSuiteTests(suiteId)
        .then((data) => {
          const seedSet = seedSelectedTestIds ? new Set(seedSelectedTestIds) : null
          const rows: RunTestRow[] = data.map((t) => ({
            id: t.id,
            name: t.name,
            selected: seedSet ? seedSet.has(t.id) : true,
          }))
          setSuiteToRun({ id: suiteId, name: suiteName })
          setSuiteTests(rows)
          setIsOpen(true)
        })
        .catch((err: unknown) => {
          if (toFailureDetail(err).status === 404) {
            showDeleted(suiteName)
            return
          }
          // A dialog listing nothing reads as "this suite has no tests".
          toastError(toFailureDetail(err).message, 'Could Not Load Suite Tests')
        })
    },
    [envSelect, toastError, showDeleted],
  )

  const toggleTest = useCallback((testId: string, selected: boolean) => {
    setSuiteTests((prev) => prev.map((t) => (t.id === testId ? { ...t, selected } : t)))
  }, [])

  const toggleAllTests = useCallback((selected: boolean) => {
    setSuiteTests((prev) => prev.map((t) => ({ ...t, selected })))
  }, [])

  // The run may delete the files of the open Test, so the window asks first (ARTIF-17).
  const submit = useCallback(async (): Promise<StartFailure> => {
    const environmentId = envSelect.selectedEnvironmentId
    if (!suiteToRun || !environmentId) return undefined
    const request = {
      type: 'suite',
      id: suiteToRun.id,
      environmentId,
      selectedTests: suiteTests.filter((t) => t.selected).map((t) => t.id),
    }
    // REQ-5.2.7.10: a refused start keeps the dialog open as the user left it, and the dialog says why.
    const refused = (err: unknown): StartFailure =>
      onRefused(err, suiteToRun.name, [{ ...suiteToRun, tests: suiteTests }])
    const start = async (): Promise<StartFailure> => {
      setIsStarting(true)
      let failure: StartFailure
      try {
        const execution = await startExecution(request)
        // REQ-5.2.1.28: a started run puts its Environment at the top of Recent, a preset Re-run one too.
        envSelect.recordRecent(environmentId)
        close()
        void navigate(`/executions/${execution.id}`)
      } catch (err) {
        failure = refused(err)
      }
      setIsStarting(false)
      return failure
    }
    return requestStart(start, () => checkExecution(request), refused)
  }, [suiteToRun, envSelect, suiteTests, navigate, close, onRefused, requestStart])

  const selectAllValue = useMemo(() => suiteTests.every((t) => t.selected), [suiteTests])

  return {
    isOpen,
    setIsOpen,
    isStarting,
    suiteToRun,
    suiteTests,
    environments: envSelect.environments,
    recentEnvironments: envSelect.recentEnvironments,
    selectedEnvironmentId: envSelect.selectedEnvironmentId,
    selectAllValue,
    openForSuite,
    close,
    toggleTest,
    toggleAllTests,
    selectEnvironment: envSelect.selectEnvironment,
    presetEnvironment: envSelect.presetEnvironment,
    submit,
    filesDialog,
    readLatest,
    goneDialog,
  }
}
