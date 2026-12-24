/** The Runtime Options menu of Run and Debug (REQ-3.2.1.2, RUN-10). */

import { useState, type ReactNode } from 'react'
import { Settings2 } from 'lucide-react'
import { OptionsMenuFooter } from '@/components/shared/options-menu-footer'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { differs, type RuntimeOptions } from '@/features/workbench/stores/canvas-options-store'
import { LOG_LEVELS, type LogLevel } from '@/lib/log-levels'
import { cn } from '@/lib/utils'

const TITLE = 'Runtime Options'
const LEVEL_SELECT_ID = 'run-log-level'
// Room at the window's right edge for the Log Level list and the Restore Defaults hint, which are wider than their place.
const EDGE_ROOM = { right: 38 }

export interface RuntimeOptionsPopoverProps {
  options: RuntimeOptions
  defaults: RuntimeOptions
  onOptionsChange?: (changes: Partial<RuntimeOptions>) => void
  onRestoreDefaults?: () => void
  /** Mirror lock: a watching viewer cannot change the options. */
  disabled?: boolean
}

function OptionBox({
  testId,
  label,
  checked,
  onChange,
}: Readonly<{ testId: string; label: string; checked: boolean; onChange: (checked: boolean) => void }>) {
  return (
    <label className="flex cursor-pointer items-center gap-2">
      <Checkbox data-testid={testId} checked={checked} onCheckedChange={(next) => onChange(next === true)} />
      <span className="text-sm">{label}</span>
    </label>
  )
}

export function RuntimeOptionsPopover({
  options,
  defaults,
  onOptionsChange,
  onRestoreDefaults,
  disabled,
}: Readonly<RuntimeOptionsPopoverProps>): ReactNode {
  const [open, setOpen] = useState(false)
  const counts =
    options.resetStateOnRun ||
    options.pauseOnErrors ||
    options.pauseOnFirstBlock ||
    options.logLevel !== defaults.logLevel

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          data-testid="debug-options-gear"
          variant="ghost"
          size="sm"
          disabled={disabled}
          // The ghost button's own color wins over the plain utility.
          className={cn('h-8 w-8 p-0', counts && 'text-primary text-primary!')}
        >
          <Settings2 className="h-4 w-4" />
          <span className="sr-only">{TITLE}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        data-testid="runtime-options-popover"
        align="start"
        sideOffset={8}
        collisionPadding={EDGE_ROOM}
        className="w-56 p-0"
        aria-label={TITLE}
      >
        <div className="space-y-3 p-3">
          <div className="text-sm font-medium">{TITLE}</div>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor={LEVEL_SELECT_ID} className="text-sm">
                Log Level
              </label>
              <Select value={options.logLevel} onValueChange={(level) => onOptionsChange?.({ logLevel: level as LogLevel })}>
                <SelectTrigger
                  id={LEVEL_SELECT_ID}
                  aria-label="Log Level"
                  translate="no"
                  data-testid="log-level-select"
                  className="h-6 w-24 text-xs font-normal transition-[transform,background-color,border-color] duration-150 hover:border-border hover:bg-accent active:scale-95"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent translate="no">
                  {LOG_LEVELS.map((level) => (
                    <SelectItem key={level} value={level}>
                      {level}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <OptionBox
              testId="reset-state-checkbox"
              label="Reset State on Run"
              checked={options.resetStateOnRun}
              onChange={(resetStateOnRun) => onOptionsChange?.({ resetStateOnRun })}
            />
            <OptionBox
              testId="pause-on-errors-checkbox"
              label="Pause on Errors"
              checked={options.pauseOnErrors}
              onChange={(pauseOnErrors) => onOptionsChange?.({ pauseOnErrors })}
            />
          </div>
          <div className="space-y-2">
            <div className="text-xs font-medium text-muted-foreground">Debug</div>
            <OptionBox
              testId="pause-on-first-checkbox"
              label="Pause on First Block"
              checked={options.pauseOnFirstBlock}
              onChange={(pauseOnFirstBlock) => onOptionsChange?.({ pauseOnFirstBlock })}
            />
          </div>
        </div>
        <OptionsMenuFooter
          changed={differs(options, defaults)}
          onRestore={onRestoreDefaults}
          onClose={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  )
}
