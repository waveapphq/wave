/** Settings > General > Secret Masking (REQ-4.7.16, SETTINGS-14). */

import { Switch } from '@/components/ui/switch'
import type { MaskingSettings } from '@/features/settings/api/admin'
import { GeneralPage } from '@/features/settings/components/general-page'
import { SettingsRowGroup } from '@/features/settings/components/settings-row-group'
import type { UseSecretMaskingSettingsResult } from '@/features/settings/container/use-secret-masking-settings'

const MASKING_ROWS: ReadonlyArray<{
  key: keyof MaskingSettings
  testKey: string
  title: string
  description: string
}> = [
  {
    key: 'runOutput',
    testKey: 'run-output',
    title: 'Reveal secrets in run output',
    description:
      'Show secret values in run logs, console, and reports. Individual blocks can override this (Always reveal / Always mask).',
  },
  {
    key: 'testVariables',
    testKey: 'test-variables',
    title: 'Reveal test variables',
    description:
      "Show a test's secret variable values in the workbench Variable Manager panel and its watchers.",
  },
  {
    key: 'sharedVariables',
    testKey: 'shared-variables',
    title: 'Reveal global, regression, and suite variables',
    description: 'Show secret values in the global, regression, and suite variable editors.',
  },
  {
    key: 'credentialInputs',
    testKey: 'credential-inputs',
    title: 'Unmask plugin credential input fields',
    description:
      'Show the stored value of a plugin credential input field (e.g. an SSH password or ' +
      'private key) in the block config, instead of masking it write-only.',
  },
]

const SKELETON_ROWS = MASKING_ROWS.map((row) => row.testKey)

function RevealingCue({ testKey }: Readonly<{ testKey: string }>) {
  return (
    <span
      data-testid={`masking-${testKey}-revealing`}
      className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400"
    >
      <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
      <span>Revealing</span>
    </span>
  )
}

interface MaskingRowsProps {
  masking: MaskingSettings
  disabled: boolean
  onToggle: UseSecretMaskingSettingsResult['stage']
}

function MaskingRows({ masking, disabled, onToggle }: Readonly<MaskingRowsProps>) {
  return (
    <SettingsRowGroup>
      {MASKING_ROWS.map((row) => {
        const on = masking[row.key]
        return (
          <SettingsRowGroup.Row
            key={row.key}
            data-testid={`masking-${row.testKey}-row`}
            label={row.title}
            help={row.description}
            adornment={on ? <RevealingCue testKey={row.testKey} /> : undefined}
            control={
              <Switch
                data-testid={`masking-${row.testKey}-toggle`}
                aria-label={row.title}
                checked={on}
                disabled={disabled}
                onCheckedChange={(value) => onToggle(row.key, value)}
              />
            }
          />
        )
      })}
    </SettingsRowGroup>
  )
}

export function GeneralSecretMaskingTab({ masking }: Readonly<{ masking: UseSecretMaskingSettingsResult }>) {
  const { staged, saving, stage } = masking
  return (
    <GeneralPage
      title="Secret Masking"
      subtitle="Secrets are masked everywhere by default. Reveal them system-wide per surface:"
      page={masking}
      data-testid="general-secret-masking-tab"
    >
      {staged ? (
        <MaskingRows masking={staged} disabled={saving} onToggle={stage} />
      ) : (
        <SettingsRowGroup.Skeleton rows={SKELETON_ROWS} help controlClassName="h-5 w-9" />
      )}
      <SettingsRowGroup.Footer data-testid="masking-carveout-footnote">
        Exports (per-export choice) and encryption at rest are governed separately and are
        unaffected.
      </SettingsRowGroup.Footer>
    </GeneralPage>
  )
}
