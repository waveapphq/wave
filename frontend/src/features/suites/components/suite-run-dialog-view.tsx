import type { ReactNode } from 'react'
import { RunWindowGoneDialog, type RunWindowGone } from '@/components/shared/dialogs/no-longer-available-dialog'
import { RunDialog, type Environment, type StartFailure } from '@/components/shared/dialogs/run-dialog'
import { ReplaceFilesDialog, type ReplaceFilesDialogProps } from '@/features/workbench/common/canvas/dialogs/replace-files-dialog'

interface SuiteRunDialogHook {
  filesDialog: ReplaceFilesDialogProps
  goneDialog: RunWindowGone['dialog']
  readLatest: () => Promise<unknown>
  isOpen: boolean
  setIsOpen: (open: boolean) => void
  isStarting: boolean
  suiteToRun: { id: string; name: string } | null
  suiteTests: Array<{ id: string; name: string; selected: boolean }>
  environments: Environment[]
  recentEnvironments: Environment[]
  selectedEnvironmentId: string | null
  toggleTest: (testId: string, selected: boolean) => void
  toggleAllTests: (selected: boolean) => void
  selectEnvironment: (envId: string | null) => void
  submit: () => Promise<StartFailure>
  close: () => void
}

export function SuiteRunDialogView({
  hook,
}: Readonly<{
  hook: SuiteRunDialogHook
}>): ReactNode {
  return (
    <>
      <RunDialog
        open={hook.isOpen}
        onOpenChange={hook.setIsOpen}
        onOpened={hook.readLatest}
        entityType="suite"
        entityName={hook.suiteToRun?.name ?? ''}
        entityId={hook.suiteToRun?.id ?? ''}
        suiteTests={{ tests: hook.suiteTests }}
        onTestSelectionChange={hook.toggleTest}
        onSelectAll={hook.toggleAllTests}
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
