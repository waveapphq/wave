/** Settings > General > Time Zone (SETTINGS-14). */

import { GeneralPage } from '@/features/settings/components/general-page'
import { SettingsRowGroup } from '@/features/settings/components/settings-row-group'
import { SettingsRowSelect, type SettingsRowSelectOption } from '@/features/settings/components/settings-row-select'
import type { UseTimeZoneSettingResult } from '@/features/settings/container/use-time-zone-setting'
import type { TimezoneMode } from '@/lib/timestamp-format'

const TIMEZONE_OPTIONS: ReadonlyArray<SettingsRowSelectOption<TimezoneMode>> = [
  { value: 'local', label: 'Browser local' },
  { value: 'utc', label: 'UTC' },
]

export function GeneralTimeZoneTab({ timeZone }: Readonly<{ timeZone: UseTimeZoneSettingResult }>) {
  return (
    <GeneralPage
      title="Time Zone"
      subtitle="How timestamps are shown in this browser."
      page={timeZone}
      data-testid="general-time-zone-tab"
    >
      <SettingsRowGroup>
        <SettingsRowGroup.Row
          label="Time Zone"
          control={
            <SettingsRowSelect
              data-testid="timezone-select"
              className="w-44"
              value={timeZone.timezone}
              options={TIMEZONE_OPTIONS}
              disabled={timeZone.saving}
              onChange={timeZone.stage}
            />
          }
        />
      </SettingsRowGroup>
    </GeneralPage>
  )
}
