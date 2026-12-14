/** The one Environment list of every Environment window (REQ-5.2.1.28). */

import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Check } from 'lucide-react'
import { ScrollArea } from '@/components/ui/scroll-area'
import { SearchInput } from '@/components/ui/search-input'
import { Separator } from '@/components/ui/separator'
import {
  ENV_OPTION_ATTR,
  ENV_PICKER_ATTR,
  ManageEnvironmentsButton,
  moveEnvironmentFocus,
} from '@/components/shared/manage-environments-button'
import { cn } from '@/lib/utils'

export interface EnvironmentListItem {
  id: string
  name: string
}

interface EnvironmentGroup {
  label?: string
  environments: EnvironmentListItem[]
}

export interface EnvironmentListProps {
  environments: EnvironmentListItem[]
  /** The Environments runs used, newest run first. */
  recentEnvironments: EnvironmentListItem[]
  selectedEnvironmentId: string | null
  onSelect: (envId: string) => void
  /** Closes the window before Manage Environments opens its page. */
  onClose: () => void
  searchRef: React.Ref<HTMLInputElement>
  /** The whole list, whose height the window follows at opening. */
  listRef: React.Ref<HTMLDivElement>
}

const byName = (a: EnvironmentListItem, b: EnvironmentListItem) => a.name.localeCompare(b.name)

/** The chosen one, the other recent ones and the rest, each Environment once. */
function groupEnvironments(
  sorted: EnvironmentListItem[],
  recentEnvironments: EnvironmentListItem[],
  chosenId: string | null,
): EnvironmentGroup[] {
  const byId = new Map(sorted.map((env) => [env.id, env]))
  const chosen = sorted.filter((env) => env.id === chosenId)
  const recent = recentEnvironments.flatMap(({ id }) => {
    const env = byId.get(id)
    return env && id !== chosenId ? [env] : []
  })
  const recentIds = new Set(recent.map((env) => env.id))
  const others = sorted.filter((env) => env.id !== chosenId && !recentIds.has(env.id))
  return [
    { environments: chosen },
    { label: 'Recent', environments: recent },
    { label: recent.length > 0 ? 'Others' : undefined, environments: others },
  ].filter((group) => group.environments.length > 0)
}

export function EnvironmentList({
  environments,
  recentEnvironments,
  selectedEnvironmentId,
  onSelect,
  onClose,
  searchRef,
  listRef,
}: Readonly<EnvironmentListProps>) {
  const [search, setSearch] = useState('')
  // The choice the window opened with stays on top: rows never move while it is open.
  const [chosenAtOpening] = useState(selectedEnvironmentId)
  const filledRowRef = useRef<HTMLButtonElement>(null)

  const sorted = useMemo(() => environments.toSorted(byName), [environments])
  const searching = search !== ''
  const groups = useMemo(() => {
    if (!searching) return groupEnvironments(sorted, recentEnvironments, chosenAtOpening)
    const query = search.toLowerCase()
    const matches = sorted.filter((env) => env.name.toLowerCase().includes(query))
    return matches.length > 0 ? [{ environments: matches }] : []
  }, [sorted, recentEnvironments, chosenAtOpening, search, searching])

  useLayoutEffect(() => {
    if (!searching) filledRowRef.current?.scrollIntoView({ block: 'nearest' })
  }, [searching])

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    moveEnvironmentFocus(event)
    if (event.key !== 'Enter') return
    const rows = groups.flatMap((group) => group.environments)
    if (rows.length === 1) onSelect(rows[0].id)
  }

  return (
    <div className="flex h-full flex-col" {...ENV_PICKER_ATTR}>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Environment
      </h3>

      <SearchInput
        ref={searchRef}
        inputTestId="run-dialog-env-search"
        aria-label="Search environments"
        className="mb-4 w-full"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        onKeyDown={handleSearchKeyDown}
      />

      {/* The viewport's table wrapper would widen every row to the longest name. */}
      <ScrollArea
        data-testid="environments-scroll-area"
        className="flex-1 -mr-2 pr-2 [&_[data-radix-scroll-area-viewport]>div]:!block"
      >
        <div ref={listRef} data-testid="all-environments" className="pb-2">
          {groups.map(({ label, environments: rows }, index) => (
            <div key={rows[0].id}>
              {index > 0 && <Separator className="my-2" />}
              {label !== undefined && (
                <div className="mb-1 py-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground/70">
                  {label}
                </div>
              )}
              <div className="space-y-0.5">
                {rows.map((env) => {
                  const filled = env.id === selectedEnvironmentId
                  return (
                    <button
                      key={env.id}
                      ref={filled ? filledRowRef : undefined}
                      type="button"
                      data-env-id={env.id}
                      {...ENV_OPTION_ATTR}
                      aria-current={filled ? 'true' : undefined}
                      onKeyDown={moveEnvironmentFocus}
                      onClick={() => onSelect(env.id)}
                      className={cn(
                        'flex w-full cursor-pointer items-center justify-between rounded border-0 px-2 py-1.5 text-left text-sm transition-colors',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset',
                        filled
                          ? 'bg-primary text-primary-foreground focus-visible:ring-foreground'
                          : 'bg-transparent hover:bg-muted focus-visible:ring-ring',
                      )}
                    >
                      <span className="truncate">{env.name}</span>
                      {filled && <Check data-testid="checkmark-icon" className="ml-2 h-4 w-4 flex-shrink-0" />}
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
          {searching && groups.length === 0 && (
            <div className="px-2 py-4 text-center text-sm text-muted-foreground">No environments found</div>
          )}
        </div>
      </ScrollArea>

      <div className="border-t pt-2">
        <ManageEnvironmentsButton onClose={onClose} />
      </div>
    </div>
  )
}
