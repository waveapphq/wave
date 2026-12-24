/** The console's Display Options menu (REQ-3.4.2.7). */

import { memo, useState } from 'react'
import { Settings } from 'lucide-react'
import { OptionsMenuFooter } from '@/components/shared/options-menu-footer'
import { TextSizeStepper } from '@/components/shared/text-size-stepper'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import type { DisplaySettings } from '@/types/console'

type SwitchKey = 'showTimestamps' | 'showLevel' | 'showSource' | 'showSystemLogs'

interface SwitchRow {
  id: string
  label: string
  setting: SwitchKey
}

const COLUMN_ROWS: readonly SwitchRow[] = [
  { id: 'timestamps', label: 'Timestamps', setting: 'showTimestamps' },
  { id: 'level', label: 'Level', setting: 'showLevel' },
  { id: 'source', label: 'Source', setting: 'showSource' },
]
const LINE_ROWS: readonly SwitchRow[] = [{ id: 'system-logs', label: 'System Logs', setting: 'showSystemLogs' }]
const ROW_CLASS = 'settings-row flex h-7 items-center justify-between gap-6'

export interface ConsoleSettingsProps {
  settings: DisplaySettings
  onSettingsChange: (changes: Partial<DisplaySettings>) => void
  /** An option differs from its default. */
  changed?: boolean
  onRestoreDefaults?: () => void
}

function SwitchGroup({
  title,
  rows,
  settings,
  onSettingsChange,
}: Readonly<{ title: string; rows: readonly SwitchRow[] } & Pick<ConsoleSettingsProps, 'settings' | 'onSettingsChange'>>) {
  return (
    <>
      <div className="mb-1 text-xs font-medium text-muted-foreground">{title}</div>
      {rows.map(({ id, label, setting }) => (
        <div key={id} data-testid={`settings-row-${id}`} className={ROW_CLASS}>
          <label htmlFor={`show-${id}`} className="cursor-pointer text-sm">
            {label}
          </label>
          <Switch
            id={`show-${id}`}
            size="sm"
            checked={settings[setting]}
            onCheckedChange={(checked) => onSettingsChange({ [setting]: checked })}
          />
        </div>
      ))}
      <div className="my-2 h-px bg-border" />
    </>
  )
}

export const ConsoleSettings = memo(function ConsoleSettings({
  settings,
  onSettingsChange,
  changed = false,
  onRestoreDefaults,
}: Readonly<ConsoleSettingsProps>) {
  const [open, setOpen] = useState(false)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-6 w-6 transition-[transform,background-color] duration-150 hover:bg-zinc-700 hover:scale-110 active:scale-95"
          aria-label="Console settings"
          aria-haspopup="dialog"
        >
          <Settings className="h-4 w-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-max p-0" align="end" aria-label="Display Options">
        <div className="p-3 pb-2">
          <SwitchGroup title="Columns" rows={COLUMN_ROWS} settings={settings} onSettingsChange={onSettingsChange} />
          <SwitchGroup title="Lines" rows={LINE_ROWS} settings={settings} onSettingsChange={onSettingsChange} />
          <div data-testid="settings-row-font-size" className={ROW_CLASS}>
            <span className="text-sm">Text Size</span>
            <TextSizeStepper value={settings.fontSize} onChange={(fontSize) => onSettingsChange({ fontSize })} />
          </div>
        </div>
        <OptionsMenuFooter changed={changed} onRestore={onRestoreDefaults} onClose={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  )
})
