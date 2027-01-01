/** The window that says what was deleted or taken out while a person was picking it (REQ-5.2.1.28). */

import { useCallback, useId, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { TriangleAlert } from 'lucide-react'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { handFocusBack } from '@/components/ui/tooltip'
import { BreadcrumbSegmentIcon } from '@/components/shared/breadcrumb-segment-icon'
import type { StartFailure } from '@/components/shared/dialogs/run-dialog'
import { TruncatedName } from '@/components/shared/truncated-name'
import { toFailureDetail } from '@/lib/failure-detail'
import { pluralize } from '@/lib/pluralize'
import { cn } from '@/lib/utils'
import type { ApiErrorDetails, MissingPicks } from '@/services/api-client/types'

// What is gone, in words

interface Named {
  id: string
  name: string
}

/** What the Run window offered, by which the ids of a refusal get their names. */
export interface OfferedPicks {
  environmentName: string
  /** The Suites of a Regression, or the one Suite that was started; none for a Test. */
  suites: Array<Named & { tests: Named[] }>
  /** A Regression lists the Tests under their Suites. */
  bySuite: boolean
}

interface GoneGroup {
  id: string
  /** The Suite over its Tests; absent where only one Suite was started. */
  suite?: string
  tests: Named[]
}

export interface Gone {
  line: string
  /** Every name the line only counts. */
  groups: GoneGroup[]
}

/** What a refused start names as gone; null for any other failure. */
export function missingPicks(error: unknown): MissingPicks | null {
  const details = (error as { details?: ApiErrorDetails } | null)?.details
  return (details as { missing?: MissingPicks } | undefined)?.missing ?? null
}

export function deletedLine(noun: 'Test' | 'Suite' | 'Regression' | 'Environment', name: string): string {
  return `${noun} "${name}" was deleted.`
}

function named(noun: string, items: Named[]): string {
  return items.length === 1 ? `${noun} "${items[0].name}"` : pluralize(items.length, noun)
}

function deletedSentence(environments: Named[], suites: Named[], tests: Named[]): string[] {
  const kinds: Array<[string, Named[]]> = [
    ['Environment', environments],
    ['Suite', suites],
    ['Test', tests],
  ]
  const parts = kinds.filter(([, items]) => items.length > 0).map(([noun, items]) => named(noun, items))
  if (parts.length === 0) return []
  const verb = environments.length + suites.length + tests.length === 1 ? 'was' : 'were'
  const last = parts.at(-1)!
  const before = parts.slice(0, -1).join(', ')
  const all = before ? `${before} and ${last}` : last
  return [`${all} ${verb} deleted.`]
}

function takenOutSuites(suites: Named[]): string[] {
  if (suites.length === 0) return []
  return [`${named('Suite', suites)} ${suites.length === 1 ? 'is' : 'are'} no longer in this Regression.`]
}

interface Place {
  test: Named
  suite: Named
}

function takenOutTests(places: Place[]): string[] {
  const tests = differentTests(places)
  if (tests.length > 1) return [`${tests.length} Tests are no longer in their Suites.`]
  return places.map(({ test, suite }) => `Test "${test.name}" is no longer in Suite "${suite.name}".`)
}

/** A Test picked in two Suites counts once. */
function differentTests(places: Place[]): Named[] {
  return [...new Map(places.map(({ test }) => [test.id, test])).values()]
}

/** One sentence for what was deleted, then one for what was only taken out. */
export function describeGone(missing: MissingPicks, offered: OfferedPicks): Gone {
  const suitesGone = (deleted: boolean) => {
    const ids = new Set(missing.suites.filter((s) => s.deleted === deleted).map((s) => s.suite_id))
    return offered.suites.filter((suite) => ids.has(suite.id))
  }
  const testsGone = (deleted: boolean): Place[] =>
    offered.suites.flatMap((suite) => {
      const ids = new Set(
        missing.tests
          .filter((t) => t.deleted === deleted && (t.suite_id === null || t.suite_id === suite.id))
          .map((t) => t.test_id),
      )
      return suite.tests.filter((test) => ids.has(test.id)).map((test) => ({ test, suite }))
    })

  const environments = missing.environment ? [{ id: 'environment', name: offered.environmentName }] : []
  const suites = { deleted: suitesGone(true), takenOut: suitesGone(false) }
  const places = { deleted: testsGone(true), takenOut: testsGone(false) }
  const line = [
    ...deletedSentence(environments, suites.deleted, differentTests(places.deleted)),
    ...takenOutSuites(suites.takenOut),
    ...takenOutTests(places.takenOut),
  ].join(' ')

  const listedSuites = Object.values(suites).filter((some) => some.length > 1).flat()
  const listedPlaces = Object.values(places).filter((some) => differentTests(some).length > 1).flat()
  const groups = offered.suites.flatMap((suite) => {
    const ids = new Set(listedPlaces.filter((place) => place.suite.id === suite.id).map((place) => place.test.id))
    if (ids.size === 0 && !listedSuites.some((listed) => listed.id === suite.id)) return []
    const tests = suite.tests.filter((test) => ids.has(test.id))
    return [{ id: suite.id, suite: offered.bySuite ? suite.name : undefined, tests }]
  })
  return { line, groups }
}

// The window

// Lets the keyboard reach the scroll box; set from code, like the app's other focusable regions.
function makeFocusable(box: HTMLFieldSetElement | null) {
  if (box) box.tabIndex = 0
}

function GoneList({ groups, labelId }: Readonly<{ groups: GoneGroup[]; labelId: string }>) {
  return (
    <fieldset
      ref={makeFocusable}
      data-item-list
      aria-labelledby={labelId}
      className="max-h-64 min-w-0 space-y-2 overflow-y-auto overscroll-contain rounded border bg-subtle p-2 text-left text-sm"
    >
      {groups.map((group) => (
        <div key={group.id}>
          {group.suite !== undefined && (
            <TruncatedName
              value={group.suite}
              leading={<BreadcrumbSegmentIcon type="suite" iconClassName="h-4 w-4" />}
              className="max-w-none gap-1.5 text-foreground"
            />
          )}
          {group.tests.length > 0 && (
            <ul className="list-inside list-disc">
              {group.tests.map((test) => (
                <li key={test.id} className="whitespace-nowrap text-secondary">
                  <TruncatedName
                    value={test.name}
                    className="inline-flex max-w-[calc(100%-1.25rem)] align-bottom"
                    textClassName="font-normal"
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </fieldset>
  )
}

/** Escape and a click outside do nothing: only its buttons close it, and the last one has the focus on opening. */
function GoneWindow({
  gone,
  buttonsClassName,
  children,
}: Readonly<{ gone: Gone; buttonsClassName: string; children: ReactNode }>) {
  const buttonsRef = useRef<HTMLDivElement>(null)
  const lineId = useId()
  const [opener] = useState(() => document.activeElement as HTMLElement)
  return (
    <AlertDialog open>
      <AlertDialogContent
        className="max-w-md"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          const last = buttonsRef.current!.lastElementChild as HTMLElement
          last.focus()
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          // Cancel and the ways back close the Run window too, which hands focus back itself.
          if (opener.isConnected) handFocusBack(opener)
        }}
      >
        <div className="flex justify-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-amber-500/15">
            <TriangleAlert className="h-6 w-6 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          </span>
        </div>
        <AlertDialogTitle className="text-center">No Longer Available</AlertDialogTitle>
        <AlertDialogDescription className="min-w-0 break-words text-center">
          <span id={lineId}>{gone.line}</span>
        </AlertDialogDescription>
        {gone.groups.length > 0 && <GoneList groups={gone.groups} labelId={lineId} />}
        <div ref={buttonsRef} className={cn('flex gap-3 pt-2', buttonsClassName)}>
          {children}
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** Picks that are gone: go back for other ones, or give up the start. */
export function GonePicksDialog({
  gone,
  onCancel,
  onSelectNew,
}: Readonly<{ gone: Gone | null; onCancel: () => void; onSelectNew: () => void }>) {
  if (gone === null) return null
  return (
    <GoneWindow gone={gone} buttonsClassName="justify-end">
      <Button variant="outline" onClick={onCancel}>
        Cancel
      </Button>
      <Button onClick={onSelectNew}>Select New</Button>
    </GoneWindow>
  )
}

/** The Test, Suite or Regression itself is gone, which leaves one way on. */
export function GoneEntityDialog({
  line,
  buttonLabel,
  onClose,
}: Readonly<{ line: string | null; buttonLabel: string; onClose: () => void }>) {
  if (line === null) return null
  return (
    <GoneWindow gone={{ line, groups: [] }} buttonsClassName="justify-center">
      <Button onClick={onClose}>{buttonLabel}</Button>
    </GoneWindow>
  )
}

// Beside a Run window

const LISTS = {
  test: { noun: 'Test', back: 'Back to Tests', path: '/tests' },
  suite: { noun: 'Suite', back: 'Back to Suites', path: '/suites' },
  regression: { noun: 'Regression', back: 'Back to Regressions', path: '/regressions' },
} as const

interface RunWindowGoneParams {
  entityType: keyof typeof LISTS
  /** The Environments of the Run window and the pick among them. */
  environments: Named[]
  selectedEnvironmentId: string | null
  selectEnvironment: (envId: string | null) => void
  readLatest: () => Promise<unknown>
  closeRunWindow: () => void
  /** Takes what is gone out of the picks of a Suite or Regression. */
  dropMissing?: (missing: MissingPicks) => void
  /** On the list's own page: reads it again, in place of going there. */
  onBackToList?: () => void
}

export interface RunWindowGone {
  /** Opens the window for a refusal that names what is gone; answers any other with its text for the Run window. */
  onRefused: (err: unknown, entityName: string, suites?: OfferedPicks['suites']) => StartFailure
  /** Opens the window for a started Suite or Regression that is gone. */
  showDeleted: (entityName: string) => void
  dialog: RunWindowGoneDialogProps
}

interface RunWindowGoneDialogProps {
  picks: Gone | null
  entityLine: string | null
  backLabel: string
  onCancel: () => void
  onSelectNew: () => void
  onBack: () => void
}

type Open = { missing: MissingPicks; gone: Gone } | { entityLine: string } | null

export function useRunWindowGone({
  entityType,
  environments,
  selectedEnvironmentId,
  selectEnvironment,
  readLatest,
  closeRunWindow,
  dropMissing,
  onBackToList,
}: RunWindowGoneParams): RunWindowGone {
  const navigate = useNavigate()
  const [open, setOpen] = useState<Open>(null)
  const list = LISTS[entityType]

  const showDeleted = useCallback(
    (entityName: string) => setOpen({ entityLine: deletedLine(list.noun, entityName) }),
    [list],
  )

  const onRefused = useCallback(
    (err: unknown, entityName: string, suites: OfferedPicks['suites'] = []): StartFailure => {
      const missing = missingPicks(err)
      if (missing === null) return toFailureDetail(err).message
      if (missing.entity) {
        showDeleted(entityName)
        return undefined
      }
      const environmentName = environments.find((env) => env.id === selectedEnvironmentId)!.name
      const gone = describeGone(missing, { environmentName, suites, bySuite: entityType === 'regression' })
      setOpen({ missing, gone })
      return undefined
    },
    [environments, selectedEnvironmentId, entityType, showDeleted],
  )

  const picks = open !== null && 'gone' in open ? open : null
  return {
    onRefused,
    showDeleted,
    dialog: {
      picks: picks?.gone ?? null,
      entityLine: open !== null && 'entityLine' in open ? open.entityLine : null,
      backLabel: list.back,
      onCancel: () => {
        setOpen(null)
        closeRunWindow()
      },
      onSelectNew: () => {
        const { missing } = picks!
        setOpen(null)
        dropMissing?.(missing)
        if (missing.environment) selectEnvironment(null)
        // A failed read keeps the list there is.
        readLatest().catch(() => undefined)
      },
      onBack: () => {
        setOpen(null)
        closeRunWindow()
        if (onBackToList) onBackToList()
        else void navigate(list.path)
      },
    },
  }
}

/** What useRunWindowGone opens. */
export function RunWindowGoneDialog({
  picks,
  entityLine,
  backLabel,
  onCancel,
  onSelectNew,
  onBack,
}: Readonly<RunWindowGoneDialogProps>) {
  return (
    <>
      <GonePicksDialog gone={picks} onCancel={onCancel} onSelectNew={onSelectNew} />
      <GoneEntityDialog line={entityLine} buttonLabel={backLabel} onClose={onBack} />
    </>
  )
}
