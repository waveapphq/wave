/**
 * RunDialog Component
 *
 * Shared dialog for runs, and the Workbench's Environment window (REQ-5.2.1.28).
 *
 * REQ-5.2.1.37: Regression management screen (list, create, edit, version control)
 * REQ-5.2.1.36: Suite management screen (list, create, edit, organize tests)
 * REQ-5.2.1.35: Test management screen (list, create, edit, organize in suites)
 *
 * Layout:
 * - Tests and the Workbench: Single column (Environment list only) - 400px
 * - Suites/Regressions: Two columns (env selector | test list) - 960px, with a line between them to drag
 */

import { useEffect, useState, useMemo, useRef, useLayoutEffect, type ReactNode, type RefObject } from 'react'
import type { PanelImperativeHandle } from 'react-resizable-panels'
import { Button } from '@/components/ui/button'
import { SearchInput } from '@/components/ui/search-input'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { ChevronDown, ChevronRight, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { alreadyReported } from '@/lib/already-reported'
import { DuplicateTestBadge } from '@/components/shared/duplicate-test-badge'
import { EnvironmentList } from '@/components/shared/environment-list'
import { useRunWindowStore } from '@/components/shared/dialogs/run-window-store'
import { useKeptPanelSize } from '@/hooks/use-kept-panel-size'
import { useRunInProgress } from '@/hooks/use-run-in-progress'
import { TruncatedName } from '@/components/shared/truncated-name'

// ============================================================================
// Types
// ============================================================================

export interface Environment {
  id: string
  name: string
}

export interface SuiteTest {
  id: string
  name: string
  selected: boolean
}

export interface SuiteTests {
  tests: SuiteTest[]
}

export interface RegressionSuite {
  id: string
  name: string
  expanded: boolean
  tests: SuiteTest[]
}

export interface RegressionSuites {
  suites: RegressionSuite[]
}

/** What the window does with the picked Environment; `select` starts nothing and has no footer. */
export type RunDialogAction = 'run' | 'debug' | 'select'

/** Why a start failed, for the window to show; nothing when it went through. */
export type StartFailure = string | undefined

export interface RunDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Reads the Environments again at each opening; a failed read keeps the list there is. */
  onOpened: () => void | Promise<unknown>
  action?: RunDialogAction
  entityType: 'test' | 'suite' | 'regression'
  /** The window's subtitle; empty for a Test never saved, which shows none. */
  entityName: string
  entityId?: string
  // For suite: flat test list
  suiteTests?: SuiteTests
  // For regression: grouped by suite
  regressionSuites?: RegressionSuites
  // Selection handlers
  onTestSelectionChange?: (testId: string, selected: boolean) => void
  /**
   * Regression-only selection handler. Receives the suite-id alongside the
   * test-id so the same test in different suites can be selected
   * independently per context (per-(suite, test) selection model).
   */
  onRegressionTestSelectionChange?: (
    suiteId: string,
    testId: string,
    selected: boolean
  ) => void
  onSuiteSelectionChange?: (suiteId: string, selected: boolean) => void
  onSelectAll?: (selected: boolean) => void
  onSuiteExpandToggle?: (suiteId: string) => void
  /**
   * Regression-only. Map of test_id to the suite_ids in which it appears
   * (in regression order). A test with 2+ entries renders a duplicate
   * badge next to it so the user knows it will run multiple times.
   */
  duplicateTests?: Record<string, string[]>
  // Environment selection
  environments: Environment[]
  recentEnvironments: Environment[]
  selectedEnvironmentId: string | null
  onEnvironmentSelect: (envId: string) => void
  // Actions
  /** A start that answers with its failure has it shown beside the buttons (REQ-5.2.7.10). */
  onRun?: () => void | Promise<StartFailure>
  onCancel: () => void
  /** A start is under way. */
  isRunning?: boolean
}

// Test selection search: picks stay and Select All acts on shown tests (REQ-5.2.1.37)

type SelectAllState = 'checked' | 'unchecked' | 'indeterminate'

function selectionState(selected: number, total: number): SelectAllState {
  if (selected === 0) return 'unchecked'
  if (selected === total) return 'checked'
  return 'indeterminate'
}

function HiddenPicksLine({ count }: Readonly<{ count: number }>) {
  let text = ''
  if (count === 1) text = '1 selected test is hidden by the search'
  else if (count > 1) text = `${count} selected tests are hidden by the search`
  return (
    <p
      data-testid="run-dialog-hidden-picks"
      aria-live="polite"
      className={cn('text-xs text-muted-foreground', text && 'mb-2')}
    >
      {text}
    </p>
  )
}

function SelectAllRow({
  id,
  searching,
  state,
  onToggle,
}: Readonly<{ id: string; searching: boolean; state: SelectAllState; onToggle: () => void }>) {
  const label = searching ? 'Select all shown' : 'Select All'
  return (
    <div data-testid="run-dialog-select-all" className="mb-2 flex items-center gap-2 border-b pb-2">
      <Checkbox
        id={id}
        aria-label={label}
        checked={state === 'checked'}
        data-state={state}
        onCheckedChange={onToggle}
        className="h-4 w-4"
      />
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
    </div>
  )
}

// ============================================================================
// Test Selector for Suites (Variant A - flat test list)
// ============================================================================

function SuiteTestSelector({
  suiteTests,
  searchQuery,
  onSearchChange,
  onTestSelectionChange,
  onSelectAll,
}: Readonly<{
  suiteTests: SuiteTests
  searchQuery: string
  onSearchChange: (query: string) => void
  onTestSelectionChange?: (testId: string, selected: boolean) => void
  onSelectAll?: (selected: boolean) => void
}>) {
  const filteredTests = useMemo(() => {
    if (!searchQuery) return suiteTests.tests
    const query = searchQuery.toLowerCase()
    return suiteTests.tests.filter((t) => t.name.toLowerCase().includes(query))
  }, [suiteTests.tests, searchQuery])

  const { selectedCount, totalCount } = useMemo(() => {
    const selectedCount = suiteTests.tests.filter((t) => t.selected).length
    return { selectedCount, totalCount: suiteTests.tests.length }
  }, [suiteTests])

  const searching = searchQuery !== ''
  const shownSelected = filteredTests.filter((t) => t.selected).length
  const selectAllState = searching
    ? selectionState(shownSelected, filteredTests.length)
    : selectionState(selectedCount, totalCount)

  const handleSelectAll = () => {
    const select = selectAllState !== 'checked'
    if (!searching) {
      onSelectAll?.(select)
      return
    }
    for (const test of filteredTests) onTestSelectionChange?.(test.id, select)
  }

  return (
    <div className="flex h-full flex-col">
      <div data-testid="run-dialog-test-selection-header" className="mb-2 flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Tests
        </h3>
        <span data-testid="run-dialog-selected-count" className="text-xs text-muted-foreground">
          {selectedCount}/{totalCount}
        </span>
      </div>

      <SearchInput
        placeholder="Search tests…"
        aria-label="Search tests"
        className="mb-2 w-full"
        value={searchQuery}
        onChange={(e) => onSearchChange(e.target.value)}
      />

      <HiddenPicksLine count={selectedCount - shownSelected} />

      <SelectAllRow id="select-all-suite" searching={searching} state={selectAllState} onToggle={handleSelectAll} />

      <ScrollArea horizontal data-testid="run-dialog-test-scroll-area" className="flex-1 -mr-2.5 pr-2.5">
        <div data-testid="suite-tests-list" className="space-y-0.5">
          {filteredTests.map((test) => (
            <div
              key={test.id}
              data-testid="run-dialog-test-item"
              className="flex items-center gap-2 rounded px-1 py-1 hover:bg-muted/50"
            >
              <Checkbox
                id={`test-${test.id}`}
                aria-label={test.name}
                checked={test.selected}
                onCheckedChange={(checked) =>
                  onTestSelectionChange?.(test.id, !!checked)
                }
                className="h-4 w-4"
              />
              <label
                htmlFor={`test-${test.id}`}
                className="flex-1 cursor-pointer whitespace-nowrap text-sm"
              >
                {test.name}
              </label>
            </div>
          ))}
          {filteredTests.length === 0 && suiteTests.tests.length > 0 && (
            <div className="py-4 text-center text-sm text-muted-foreground">
              No tests match your search
            </div>
          )}
          {suiteTests.tests.length === 0 && (
            <div className="py-4 text-center text-sm text-muted-foreground">
              No tests in this suite
            </div>
          )}
        </div>
      </ScrollArea>
    </div>
  )
}

// ============================================================================
// Test Selector for Regressions (Variant B - suites with nested tests)
// ============================================================================

function RegressionTestSelector({
  regressionSuites,
  searchQuery,
  onSearchChange,
  onRegressionTestSelectionChange,
  onSuiteSelectionChange,
  onSelectAll,
  onSuiteExpandToggle,
  duplicateTests,
}: Readonly<{
  regressionSuites: RegressionSuites
  searchQuery: string
  onSearchChange: (query: string) => void
  onRegressionTestSelectionChange?: (
    suiteId: string,
    testId: string,
    selected: boolean
  ) => void
  onSuiteSelectionChange?: (suiteId: string, selected: boolean) => void
  onSelectAll?: (selected: boolean) => void
  onSuiteExpandToggle?: (suiteId: string) => void
  duplicateTests?: Record<string, string[]>
}>) {
  const suiteNameById = useMemo(() => {
    const map: Record<string, string> = {}
    for (const s of regressionSuites.suites) map[s.id] = s.name
    return map
  }, [regressionSuites.suites])
  // Filter suites and tests by search
  const filteredSuites = useMemo(() => {
    if (!searchQuery) return regressionSuites.suites
    const query = searchQuery.toLowerCase()
    // A suite whose name matches shows with all its tests; any other only with its matching ones.
    return regressionSuites.suites
      .map((suite) =>
        suite.name.toLowerCase().includes(query)
          ? suite
          : { ...suite, tests: suite.tests.filter((t) => t.name.toLowerCase().includes(query)) }
      )
      .filter((suite) => suite.tests.length > 0 || suite.name.toLowerCase().includes(query))
  }, [regressionSuites.suites, searchQuery])

  const { selectedCount, totalCount, suiteCount } = useMemo(() => {
    let selectedCount = 0
    let totalCount = 0
    regressionSuites.suites.forEach((suite) => {
      suite.tests.forEach((test) => {
        totalCount++
        if (test.selected) selectedCount++
      })
    })
    return { selectedCount, totalCount, suiteCount: regressionSuites.suites.length }
  }, [regressionSuites])

  const searching = searchQuery !== ''
  const shownTests = filteredSuites.flatMap((suite) => suite.tests.map((test) => ({ suiteId: suite.id, test })))
  const shownSelected = shownTests.filter(({ test }) => test.selected).length
  const selectAllState = searching
    ? selectionState(shownSelected, shownTests.length)
    : selectionState(selectedCount, totalCount)

  const handleSelectAll = () => {
    const select = selectAllState !== 'checked'
    if (!searching) {
      onSelectAll?.(select)
      return
    }
    for (const { suiteId, test } of shownTests) onRegressionTestSelectionChange?.(suiteId, test.id, select)
  }

  const getSuiteCheckboxState = (suite: RegressionSuite) => {
    const selectedInSuite = suite.tests.filter((t) => t.selected).length
    if (selectedInSuite === 0) return 'unchecked'
    if (selectedInSuite === suite.tests.length) return 'checked'
    return 'indeterminate'
  }


  return (
    <div className="flex h-full flex-col">
      <div data-testid="run-dialog-test-selection-header" className="mb-2 flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Test Selection
        </h3>
        <span data-testid="run-dialog-selected-count" className="text-xs text-muted-foreground">
          {selectedCount}/{totalCount} tests in {suiteCount} suites
        </span>
      </div>

      <SearchInput
        placeholder="Search suites or tests…"
        aria-label="Search suites and tests"
        className="mb-2 w-full"
        value={searchQuery}
        onChange={(e) => onSearchChange(e.target.value)}
      />

      <HiddenPicksLine count={selectedCount - shownSelected} />

      <SelectAllRow id="select-all-regression" searching={searching} state={selectAllState} onToggle={handleSelectAll} />

      <ScrollArea horizontal data-testid="run-dialog-test-scroll-area" className="flex-1 -mr-2.5 pr-2.5">
        <div className="space-y-1">
          {filteredSuites.map((suite) => {
            const originalSuite = regressionSuites.suites.find(s => s.id === suite.id)!
            const suiteState = getSuiteCheckboxState(originalSuite)
            const selectedInSuite = originalSuite.tests.filter((t) => t.selected).length
            const totalInSuite = originalSuite.tests.length
            return (
              <Collapsible
                key={suite.id}
                data-testid={`suite-group-${suite.id}`}
                data-suite-group
                open={suite.expanded}
                onOpenChange={() => onSuiteExpandToggle?.(suite.id)}
              >
                <div
                  data-testid={`suite-header-${suite.id}`}
                  className="flex items-center gap-1 rounded bg-muted/40 px-1.5 py-1"
                >
                  <CollapsibleTrigger asChild>
                    <button
                      data-testid="suite-group-chevron"
                      aria-label={`Show Tests of ${suite.name}`}
                      className="flex h-5 w-5 items-center justify-center rounded hover:bg-muted"
                    >
                      {suite.expanded ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </CollapsibleTrigger>
                  <Checkbox
                    data-testid="suite-group-checkbox"
                    aria-label={suite.name}
                    checked={suiteState === 'checked'}
                    data-state={suiteState}
                    onCheckedChange={() => onSuiteSelectionChange?.(suite.id, suiteState !== 'checked')}
                    disabled={totalInSuite === 0}
                    className="h-4 w-4"
                  />
                  <span data-testid="suite-group-name" className="flex-1 whitespace-nowrap text-sm font-medium">{suite.name}</span>
                  <span data-testid="suite-group-counter" className="text-xs text-muted-foreground tabular-nums">
                    {selectedInSuite}/{totalInSuite}
                  </span>
                </div>
                <CollapsibleContent>
                  <div className="ml-6 border-l border-muted pl-2 py-0.5">
                    {suite.tests.map((test) => {
                      const dupSuiteIds = duplicateTests?.[test.id] ?? []
                      const dupSuites = dupSuiteIds.map((id) => ({
                        id,
                        name: suiteNameById[id],
                      }))
                      return (
                        <div
                          key={`${suite.id}-${test.id}`}
                          data-testid="run-dialog-test-item"
                          className="flex items-center gap-2 rounded px-1 py-0.5 hover:bg-muted/30"
                        >
                          <Checkbox
                            id={`test-${suite.id}-${test.id}`}
                            aria-label={test.name}
                            checked={test.selected}
                            onCheckedChange={(checked) =>
                              onRegressionTestSelectionChange?.(suite.id, test.id, !!checked)
                            }
                            className="h-3.5 w-3.5"
                          />
                          <label
                            htmlFor={`test-${suite.id}-${test.id}`}
                            className="flex-1 cursor-pointer whitespace-nowrap text-sm"
                          >
                            {test.name}
                          </label>
                          <DuplicateTestBadge suites={dupSuites} />
                        </div>
                      )
                    })}
                    {suite.tests.length === 0 && (
                      <div className="py-1 text-xs text-muted-foreground">
                        No tests
                      </div>
                    )}
                  </div>
                </CollapsibleContent>
              </Collapsible>
            )
          })}
          {filteredSuites.length === 0 && regressionSuites.suites.length > 0 && (
            <div className="py-4 text-center text-sm text-muted-foreground">
              No suites or tests match your search
            </div>
          )}
          {regressionSuites.suites.length === 0 && (
            <div className="py-4 text-center text-sm text-muted-foreground">
              No suites in this regression
            </div>
          )}
        </div>
      </ScrollArea>
    </div>
  )
}

// ============================================================================
// Main Component
// ============================================================================

const PICK_MAX_HEIGHT = 566
const TEST_MAX_HEIGHT = 624
const TEST_MIN_HEIGHT = 360
const TEST_WIDTH = 400
const SIDEWAYS_BAR_HEIGHT = 10
const SELECTION_SIZE = { width: 960, height: 680 }
const ENVIRONMENT_PANEL_ID = 'run-window-environments'
const ENVIRONMENT_WIDTH = 280
const ENVIRONMENT_MIN_WIDTH = 200
const TESTS_MIN_WIDTH = 320

const ENTITY_TITLES = { test: 'Run Test', suite: 'Run Suite', regression: 'Run Regression' } as const

function windowTitle(action: RunDialogAction, entityType: RunDialogProps['entityType']): string {
  if (action === 'select') return 'Select Environment'
  if (action === 'debug') return 'Debug Test'
  return ENTITY_TITLES[entityType]
}

/** A suite or regression needs a picked test; a single test always runs. */
function hasTestsToRun(suiteTests?: SuiteTests, regressionSuites?: RegressionSuites): boolean {
  if (suiteTests) return suiteTests.tests.some((t) => t.selected)
  if (regressionSuites) return regressionSuites.suites.some((s) => s.tests.some((t) => t.selected))
  return true
}

/** The server's own text of the refusal, so the strip reads the same before and after a press. */
const ANOTHER_RUN = 'Another run is in progress.'

interface Reason {
  role: 'alert' | 'status'
  text: string
}

/** The one reason the window shows: another run first, then what is not picked, then why the last start failed. */
function reasonToShow(
  inProgress: boolean,
  hasEnvironment: boolean,
  hasTests: boolean,
  startFailure: StartFailure,
): Reason | null {
  if (inProgress) return { role: 'alert', text: ANOTHER_RUN }
  if (!hasEnvironment && !hasTests) return { role: 'status', text: 'Select an Environment and at least one Test.' }
  if (!hasEnvironment) return { role: 'status', text: 'Select an Environment.' }
  if (!hasTests) return { role: 'status', text: 'Select at least one Test.' }
  return startFailure ? { role: 'alert', text: startFailure } : null
}

/** Cut with an ellipsis when it does not fit beside the buttons, whole on hover and in its name. */
function ReasonStrip({ role, text }: Readonly<Reason>) {
  return (
    <div
      role={role}
      aria-label={text}
      className={cn(
        'mt-2 min-w-0 rounded-md px-3 py-1.5 text-sm sm:mr-4 sm:mt-0 sm:flex-1',
        role === 'alert' ? 'bg-destructive/10 text-destructive' : 'bg-warning/10 text-warning',
      )}
    >
      <TruncatedName value={text} className="max-w-none" textClassName="font-normal" />
    </div>
  )
}

/** Escape in a search box with text only clears it. */
function keepOpenToClearSearch(event: KeyboardEvent): void {
  const { target } = event
  if (target instanceof HTMLInputElement && target.type === 'search' && target.value !== '') event.preventDefault()
}

/** The two columns of a Suite or Regression and the line between them, which keeps its place for the browser session. */
function RunColumns({ environments, tests }: Readonly<{ environments: ReactNode; tests: ReactNode }>) {
  const width = useRunWindowStore((state) => state.environmentWidth)
  const setWidth = useRunWindowStore((state) => state.setEnvironmentWidth)
  // Read once: a changed defaultSize makes the panel register again, which ends a drag.
  const [startWidth] = useState(width ?? ENVIRONMENT_WIDTH)
  const panelRef = useRef<PanelImperativeHandle>(null)
  const keptSize = useKeptPanelSize({
    panelId: ENVIRONMENT_PANEL_ID,
    panelRef,
    orientation: 'horizontal',
    minSize: ENVIRONMENT_MIN_WIDTH,
    size: width ?? ENVIRONMENT_WIDTH,
    onKeep: setWidth,
  })

  return (
    <ResizablePanelGroup orientation="horizontal" {...keptSize.groupProps}>
      <ResizablePanel
        id={ENVIRONMENT_PANEL_ID}
        panelRef={panelRef}
        defaultSize={startWidth}
        minSize={ENVIRONMENT_MIN_WIDTH}
        onResize={(_size, _id, previous) => {
          if (previous !== undefined) keptSize.followArea()
        }}
      >
        <div className="flex h-full flex-col p-3">{environments}</div>
      </ResizablePanel>
      <ResizableHandle aria-label="Resize Environment column" {...keptSize.handleProps} />
      <ResizablePanel minSize={TESTS_MIN_WIDTH}>
        <div className="flex h-full min-w-0 flex-col p-3">{tests}</div>
      </ResizablePanel>
    </ResizablePanelGroup>
  )
}

export function RunDialog(props: Readonly<RunDialogProps>) {
  if (!props.open) return null
  return (
    <Dialog open onOpenChange={props.onOpenChange}>
      <RunDialogWindow {...props} />
    </Dialog>
  )
}

/** The one column of a Test's window, which opens as high as its list needs; a search never changes it. */
function EnvironmentColumn({
  listRef,
  environmentCount,
  maxHeight,
  onHeight,
  children,
}: Readonly<{
  listRef: RefObject<HTMLDivElement | null>
  environmentCount: number
  maxHeight: number
  onHeight: (height: number) => void
  children: ReactNode
}>) {
  useLayoutEffect(() => {
    const list = listRef.current!
    const shown = list.closest<HTMLElement>('[data-radix-scroll-area-viewport]')!
    const dialog = list.closest<HTMLElement>('[role="dialog"]')!
    // The area holds the strip of the sideways bar, which is drawn only after this.
    const strip = shown.scrollWidth > shown.clientWidth ? SIDEWAYS_BAR_HEIGHT : 0
    const needed = dialog.offsetHeight - shown.parentElement!.clientHeight + list.offsetHeight + strip
    onHeight(Math.min(maxHeight, Math.max(TEST_MIN_HEIGHT, needed)))
  }, [listRef, environmentCount, maxHeight, onHeight])
  return <div className="flex w-full flex-col p-4">{children}</div>
}

/** Mounted per opening, so its searches and order start anew each time. */
function RunDialogWindow({
  onOpenChange,
  onOpened,
  action = 'run',
  entityType,
  entityName,
  suiteTests,
  regressionSuites,
  onTestSelectionChange,
  onRegressionTestSelectionChange,
  onSuiteSelectionChange,
  onSelectAll,
  onSuiteExpandToggle,
  duplicateTests,
  environments,
  recentEnvironments,
  selectedEnvironmentId,
  onEnvironmentSelect,
  onRun,
  onCancel,
  isRunning = false,
}: Readonly<RunDialogProps>) {
  const [testSearchQuery, setTestSearchQuery] = useState('')
  const [startFailure, setStartFailure] = useState<StartFailure>()
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [opener] = useState(() => document.activeElement as HTMLElement)

  // Determine if we show test selection (horizontal layout)
  const showTestSelection = entityType === 'suite' || entityType === 'regression'
  const testMaxHeight = action === 'select' ? PICK_MAX_HEIGHT : TEST_MAX_HEIGHT
  const [testHeight, setTestHeight] = useState(testMaxHeight)

  const { inProgress, reportInProgress } = useRunInProgress(action !== 'select')
  const hasTests = hasTestsToRun(
    entityType === 'suite' ? suiteTests : undefined,
    entityType === 'regression' ? regressionSuites : undefined,
  )
  const reason = reasonToShow(inProgress, Boolean(selectedEnvironmentId), hasTests, startFailure)

  const openedRef = useRef(onOpened)
  useEffect(() => {
    // A failed read keeps the list there is, and says nothing.
    Promise.resolve(openedRef.current()).catch(() => undefined)
  }, [])

  const handleRun = async () => {
    setStartFailure(undefined)
    const failure = await onRun?.()
    if (failure === ANOTHER_RUN) reportInProgress()
    else if (failure) setStartFailure(failure)
  }

  /** A change of the choices takes the failure of the last start away. */
  function changing<A extends unknown[]>(change: ((...args: A) => void) | undefined) {
    return (...args: A): void => {
      setStartFailure(undefined)
      change?.(...args)
    }
  }

  const title = windowTitle(action, entityType)
  const environmentList = (
    <EnvironmentList
      environments={environments}
      recentEnvironments={recentEnvironments}
      selectedEnvironmentId={selectedEnvironmentId}
      onSelect={changing(onEnvironmentSelect)}
      onClose={() => onOpenChange(false)}
      searchRef={searchRef}
      listRef={listRef}
    />
  )

  return (
    <DialogContent
      hideCloseButton
      data-testid="run-dialog-content"
      {...(entityName ? {} : { 'aria-describedby': undefined })}
      style={showTestSelection ? SELECTION_SIZE : { width: TEST_WIDTH, height: testHeight }}
      onOpenAutoFocus={(event) => {
        event.preventDefault()
        searchRef.current!.focus()
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault()
        opener.focus()
      }}
      onEscapeKeyDown={keepOpenToClearSearch}
      className="flex max-h-[90vh] max-w-[90vw] flex-col gap-0 overflow-hidden p-0"
    >
      {/* Title first so it registers with Radix's Dialog context before any
          sibling paints; the visible header row below mirrors it. */}
      <DialogTitle data-testid="run-dialog-title" className="sr-only">
        {title}
      </DialogTitle>
      {entityName && (
        <DialogDescription data-testid="run-dialog-subtitle-sr" className="sr-only">
          {entityName}
        </DialogDescription>
      )}

      {/* Visible header row: the visible mirrors for sighted users. */}
      <div className="relative flex flex-col space-y-1.5 text-left flex-shrink-0 border-b px-4 py-3">
        <h2 aria-hidden="true" data-testid="run-dialog-title-visible" className="text-base font-semibold leading-none tracking-tight">{title}</h2>
        {entityName && (
          <p aria-hidden="true" data-testid="run-dialog-subtitle" className="text-sm text-muted-foreground">
            {entityName}
          </p>
        )}
        <button
          data-testid="run-dialog-close"
          type="button"
          onClick={onCancel}
          className="absolute right-3 top-3 rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
          aria-label="Close"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Main content area */}
      <div className="flex min-h-0 flex-1">
        {showTestSelection ? (
          <RunColumns
            environments={environmentList}
            tests={
              <>
                {entityType === 'suite' && suiteTests && (
                  <SuiteTestSelector
                    suiteTests={suiteTests}
                    searchQuery={testSearchQuery}
                    onSearchChange={setTestSearchQuery}
                    onTestSelectionChange={changing(onTestSelectionChange)}
                    onSelectAll={changing(onSelectAll)}
                  />
                )}
                {entityType === 'regression' && regressionSuites && (
                  <RegressionTestSelector
                    regressionSuites={regressionSuites}
                    searchQuery={testSearchQuery}
                    onSearchChange={setTestSearchQuery}
                    onRegressionTestSelectionChange={changing(onRegressionTestSelectionChange)}
                    onSuiteSelectionChange={changing(onSuiteSelectionChange)}
                    onSelectAll={changing(onSelectAll)}
                    onSuiteExpandToggle={onSuiteExpandToggle}
                    duplicateTests={duplicateTests}
                  />
                )}
              </>
            }
          />
        ) : (
          <EnvironmentColumn
            listRef={listRef}
            environmentCount={environments.length}
            maxHeight={testMaxHeight}
            onHeight={setTestHeight}
          >
            {environmentList}
          </EnvironmentColumn>
        )}
      </div>

      {/* Footer - compact; a window that starts nothing has none */}
      {action !== 'select' && (
        <div
          data-testid="run-dialog-footer"
          className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end sm:space-x-2 flex-shrink-0 border-t px-4 py-3"
        >
          {reason && <ReasonStrip {...reason} />}
          <Button data-testid="run-dialog-cancel" variant="outline" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            data-testid="run-dialog-run"
            size="sm"
            onClick={() => { handleRun().catch(alreadyReported) }}
            disabled={inProgress || !selectedEnvironmentId || !hasTests}
            loading={isRunning}
          >
            {action === 'debug' ? 'Debug' : 'Run'}
          </Button>
        </div>
      )}
    </DialogContent>
  )
}
