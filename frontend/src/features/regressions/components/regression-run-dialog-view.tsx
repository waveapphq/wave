import type { ReactNode } from 'react'
import { RunWindowGoneDialog, type RunWindowGone } from '@/components/shared/dialogs/no-longer-available-dialog'
import { RunDialog, type Environment, type StartFailure } from '@/components/shared/dialogs/run-dialog'
import { ReplaceFilesDialog, type ReplaceFilesDialogProps } from '@/features/workbench/common/canvas/dialogs/replace-files-dialog'

interface RegressionRunDialogHook {
  filesDialog: ReplaceFilesDialogProps
  goneDialog: RunWindowGone['dialog']
  readLatest: () => Promise<unknown>
  isOpen: boolean
  setIsOpen: (open: boolean) => void
  isStarting: boolean
  regressionToRun: { id: string; name: string } | null
  regressionSuites: Array<{ id: string; name: string; expanded: boolean; tests: Array<{ id: string; name: string; selected: boolean }> }>
  environments: Environment[]
  recentEnvironments: Environment[]
  selectedEnvironmentId: string | null
  duplicateTests: Record<string, string[]>
  togglePair: (suiteId: string, testId: string, selected: boolean) => void
  toggleSuite: (suiteId: string, selected: boolean) => void
  toggleAll: (selected: boolean) => void
  toggleSuiteExpand: (suiteId: string) => void
  selectEnvironment: (envId: string | null) => void
  submit: () => Promise<StartFailure>
  close: () => void
}

export function RegressionRunDialogView({
  hook,
}: Readonly<{
  hook: RegressionRunDialogHook
}>): ReactNode {
  return (
    <>
      <RunDialog
        open={hook.isOpen}
        onOpenChange={hook.setIsOpen}
        onOpened={hook.readLatest}
        entityType="regression"
        entityName={hook.regressionToRun?.name ?? ''}
        entityId={hook.regressionToRun?.id ?? ''}
        regressionSuites={{ suites: hook.regressionSuites }}
        onRegressionTestSelectionChange={hook.togglePair}
        onSuiteSelectionChange={hook.toggleSuite}
        onSelectAll={hook.toggleAll}
        onSuiteExpandToggle={hook.toggleSuiteExpand}
        duplicateTests={hook.duplicateTests}
        environments={hook.environments}
        recentEnvironments={hook.recentEnvironments}
        selectedEnvironmentId={hook.selectedEnvironmentId}
        onEnvironmentSelect={hook.selectEnvironment}
        onRun={hook.submit}
        onCancel={hook.close}
        isRunning={hook.isStarting}
      />
      <ReplaceFilesDialog {...hook.filesDialog} />
      <RunWindowGoneDialog {...hook.goneDialog} />
    </>
  )
}
