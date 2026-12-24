/** Settings > General > Logging (REQ-3.7.2.6, REQ-4.7.18). */

import { GeneralPage } from '@/features/settings/components/general-page'
import { SettingsRowGroup } from '@/features/settings/components/settings-row-group'
import { SettingsRowSelect, type SettingsRowSelectOption } from '@/features/settings/components/settings-row-select'
import type { LoggingFields, UseLoggingSettingsResult } from '@/features/settings/container/use-logging-settings'
import { LOG_LEVELS, type LogLevel } from '@/lib/log-levels'

const LEVEL_OPTIONS: ReadonlyArray<SettingsRowSelectOption<LogLevel>> = LOG_LEVELS.map((level) => ({
  value: level,
  label: level,
}))

const ROWS: ReadonlyArray<{ field: keyof LoggingFields; testId: string; label: string; help: string }> = [
  {
    field: 'level',
    testId: 'log-level-select',
    label: 'WAVE Log Level',
    help: 'What the WAVE server writes to its own log.',
  },
  {
    field: 'runLevel',
    testId: 'run-log-level-select',
    label: 'Run Log Level',
    help: 'What Tests, Suites, Regressions and Functions write when they run.',
  },
]
const SKELETON_ROWS = ROWS.map((row) => row.field)

export function GeneralLoggingTab({ logging }: Readonly<{ logging: UseLoggingSettingsResult }>) {
  const { staged, saving, stage } = logging
  return (
    <GeneralPage title="Logging" page={logging} data-testid="general-logging-tab">
      {staged ? (
        <SettingsRowGroup>
          {ROWS.map(({ field, testId, label, help }) => (
            <SettingsRowGroup.Row
              key={field}
              label={label}
              help={help}
              control={
                <SettingsRowSelect
                  data-testid={testId}
                  className="w-32"
                  translate="no"
                  value={staged[field]}
                  options={LEVEL_OPTIONS}
                  disabled={saving}
                  onChange={(level) => stage(field, level)}
                />
              }
            />
          ))}
        </SettingsRowGroup>
      ) : (
        <SettingsRowGroup.Skeleton rows={SKELETON_ROWS} help controlClassName="h-9 w-32" />
      )}
    </GeneralPage>
  )
}
