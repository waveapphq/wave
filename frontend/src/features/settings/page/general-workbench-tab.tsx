/** Settings > General > Workbench (REQ-4.7.17): what the runtime and console options start with. */

import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { TextSizeStepper } from '@/components/shared/text-size-stepper'
import { Switch } from '@/components/ui/switch'
import { GeneralPage } from '@/features/settings/components/general-page'
import { SettingsRowGroup } from '@/features/settings/components/settings-row-group'
import type {
  UseWorkbenchDefaultsResult,
  WorkbenchDefaultFields,
} from '@/features/settings/container/use-workbench-defaults'

type SwitchField = Exclude<keyof WorkbenchDefaultFields, 'fontSize'>

interface SwitchRow {
  field: SwitchField
  label: string
  help: string
}

const RUNTIME_ROWS: readonly SwitchRow[] = [
  {
    field: 'resetStateOnRun',
    label: 'Reset State on Run',
    help: 'Clears what the last run left before each Run or Debug from the toolbar.',
  },
  {
    field: 'pauseOnErrors',
    label: 'Pause on Errors',
    help: 'Stops at the failed Block until the run is continued.',
  },
  {
    field: 'pauseOnFirstBlock',
    label: 'Pause on First Block',
    help: 'Stops before the first Block runs. Applies to Debug only.',
  },
]
const CONSOLE_ROWS: readonly SwitchRow[] = [
  { field: 'showTimestamps', label: 'Timestamps', help: 'Column with the time of each line.' },
  { field: 'showLevel', label: 'Level', help: 'Column with the log level of each line.' },
  { field: 'showSource', label: 'Source', help: 'Column with the Block that wrote each line.' },
  {
    field: 'showSystemLogs',
    label: 'System Logs',
    help: 'Lines WAVE writes itself, such as the start and end of a run.',
  },
]
const RUNTIME_SKELETON = ['log-level', ...RUNTIME_ROWS.map((row) => row.field)]
const CONSOLE_SKELETON = [...CONSOLE_ROWS.map((row) => row.field), 'text-size']

function OptionGroup({ title, children }: Readonly<{ title: string; children: ReactNode }>) {
  return (
    <div className="[&+&]:mt-4">
      <h3 className="mb-2 text-sm font-medium text-muted-foreground">{title}</h3>
      {children}
    </div>
  )
}

export function GeneralWorkbenchTab({ workbench }: Readonly<{ workbench: UseWorkbenchDefaultsResult }>) {
  const { staged, saving, stage, runLogLevel } = workbench

  const switchRows = (rows: readonly SwitchRow[], values: WorkbenchDefaultFields) =>
    rows.map(({ field, label, help }) => (
      <SettingsRowGroup.Row
        key={field}
        label={label}
        help={help}
        control={
          <Switch
            aria-label={label}
            checked={values[field]}
            disabled={saving}
            onCheckedChange={(checked) => stage(field, checked)}
          />
        }
      />
    ))

  return (
    <GeneralPage
      title="Workbench"
      subtitle="What each Test or Function starts with. Changes made in the Workbench last until it is closed."
      page={workbench}
      data-testid="general-workbench-tab"
    >
      <OptionGroup title="Runtime Options">
        {staged ? (
          <SettingsRowGroup>
            <SettingsRowGroup.Row
              label="Log Level"
              help="Follows Run Log Level, which all runs share."
              control={[
                <span key="level" className="text-sm text-muted-foreground" translate="no">
                  {runLogLevel}
                </span>,
                <Link key="link" to="/settings/general/logging" className="ml-3 text-sm text-primary hover:underline">
                  Change in Logging
                </Link>,
              ]}
            />
            {switchRows(RUNTIME_ROWS, staged)}
          </SettingsRowGroup>
        ) : (
          <SettingsRowGroup.Skeleton rows={RUNTIME_SKELETON} help controlClassName="h-5 w-9" />
        )}
      </OptionGroup>
      <OptionGroup title="Console">
        {staged ? (
          <SettingsRowGroup>
            {switchRows(CONSOLE_ROWS, staged)}
            <SettingsRowGroup.Row
              label="Text Size"
              help="Size of the console text in pixels, 10 to 18."
              control={
                <TextSizeStepper
                  value={staged.fontSize}
                  disabled={saving}
                  onChange={(size) => stage('fontSize', size)}
                />
              }
            />
          </SettingsRowGroup>
        ) : (
          <SettingsRowGroup.Skeleton rows={CONSOLE_SKELETON} help controlClassName="h-5 w-9" />
        )}
      </OptionGroup>
    </GeneralPage>
  )
}
