// WorkbenchShell: the Variable Manager width and collapsed state kept for the browser session (REQ-5.2.1.50, SHELL-9).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PanelSlotProps } from '@/features/workbench/common/shell'
import type { ResizablePanel as RealPanel } from '@/components/ui/resizable'
import { installPanelLayout, type PanelLayout } from '../../../utils/panel-layout'

type PanelProps = React.ComponentProps<typeof RealPanel>

// The panels that collapse, by the size they collapse to: 64 is the Variable Manager.
const panels = vi.hoisted(() => new Map<unknown, PanelProps>())

// The real panels, with the props they were given noted on the way.
vi.mock('@/components/ui/resizable', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/components/ui/resizable')>()
  return {
    ...real,
    ResizablePanel: (props: PanelProps) => {
      if (props.collapsedSize !== undefined) panels.set(props.collapsedSize, props)
      return <real.ResizablePanel {...props} />
    },
  }
})

import { WorkbenchShell } from '@/features/workbench/common/shell'
import { useLayoutSessionStore } from '@/stores/layout-session-store'

const VARIABLES = 64
/** The panels' area beside the closed palette (64 px) and the open one (260 px) in a 1280 px window. */
const BESIDE_CLOSED_PALETTE = 1216
const BESIDE_OPEN_PALETTE = 1020
let layout: PanelLayout

function slot(name: string) {
  return function renderSlot({ collapsed, onCollapsedChange }: PanelSlotProps) {
    return (
      <button type="button" onClick={() => onCollapsedChange(!collapsed)}>
        {name} {collapsed ? 'collapsed' : 'open'}
      </button>
    )
  }
}

/** Opens the Workbench in this tab, in live or history mode. */
async function openWorkbench(mode: 'live' | 'history' = 'live') {
  panels.clear()
  render(
    <WorkbenchShell
      mode={mode}
      actionBar={null}
      breadcrumbBar={null}
      palette={null}
      canvas={null}
      renderConsole={slot('Console')}
      renderVariableManager={slot('Variables')}
    />,
  )
  await layout.settle()
}

/** Leaves the Workbench: the shell unmounts, the tab's session store stays. */
function leaveWorkbench() {
  cleanup()
}

/** The width the Variable Manager has on screen. */
function shownWidth(): number {
  return Math.round(screen.getByRole('button', { name: /^Variables/ }).offsetWidth)
}

/** Drags the handle until the Variable Manager is that wide. */
async function dragVariablesTo(pixels: number) {
  await layout.drag(screen.getByTestId('variable-manager-resize-handle'), {
    x: shownWidth() - pixels,
  })
}

async function toggleVariables() {
  act(() => screen.getByRole('button', { name: /^Variables/ }).click())
  await layout.settle()
}

/** A size report with no drag and no change of the window, as the panel library sends while it moves things. */
async function reportVariables(pixels: number) {
  await act(async () => {
    panels.get(VARIABLES)!.onResize!(
      { inPixels: pixels, asPercentage: 10 },
      undefined,
      { inPixels: 320, asPercentage: 25 },
    )
  })
}

function keptWidth(): unknown {
  return useLayoutSessionStore.getState().values['workbench.variable-manager.width']
}

function variablesPanel(): PanelProps {
  return panels.get(VARIABLES)!
}

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  useLayoutSessionStore.setState({ values: {} })
  layout = installPanelLayout({ width: BESIDE_CLOSED_PALETTE, height: 700 })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('WorkbenchShell - Variable Manager width kept (REQ-5.2.1.50)', () => {
  it('a new tab starts the Variable Manager at 320 px, expanded', async () => {
    await openWorkbench()

    expect(shownWidth()).toBe(320)
    expect(screen.getByRole('button', { name: 'Variables open' })).toBeInTheDocument()
  })

  it('starts at the width it was given after leaving the Workbench and returning', async () => {
    await openWorkbench()
    expect(shownWidth()).toBe(320)
    await dragVariablesTo(450)
    leaveWorkbench()

    await openWorkbench()

    expect(shownWidth()).toBe(450)
  })

  it('keeps one width for the live and the history Workbench', async () => {
    await openWorkbench('live')
    await dragVariablesTo(480)
    leaveWorkbench()

    await openWorkbench('history')

    expect(shownWidth()).toBe(480)
  })

  it('starts at the kept width after a page load in the same tab', async () => {
    await openWorkbench()
    await dragVariablesTo(420)
    leaveWorkbench()
    const kept = sessionStorage.getItem('wave-layout-session')
    expect(kept).not.toBeNull()
    expect(kept).toContain('420')

    useLayoutSessionStore.setState({ values: {} })
    sessionStorage.setItem('wave-layout-session', kept!)
    await act(async () => {
      await useLayoutSessionStore.persist.rehydrate()
    })
    await openWorkbench()

    expect(shownWidth()).toBe(420)
  })

  it('expanding a collapsed panel returns to the kept width, not 320 px', async () => {
    await openWorkbench()
    await dragVariablesTo(460)

    await toggleVariables()
    expect(shownWidth()).toBe(VARIABLES)
    await toggleVariables()

    expect(shownWidth()).toBe(460)
  })

  // A changed defaultSize registers the panel again, which ends a drag in progress.
  it('keeps its start size through a drag, a collapse and an expand while the Workbench stays open', async () => {
    await openWorkbench()
    const start = variablesPanel().defaultSize

    await dragVariablesTo(450)
    expect(keptWidth()).toBe(450)
    expect(variablesPanel().defaultSize).toBe(start)

    await toggleVariables()
    expect(screen.getByRole('button', { name: 'Variables collapsed' })).toBeInTheDocument()
    expect(variablesPanel().defaultSize).toBe(start)

    await toggleVariables()
    expect(variablesPanel().defaultSize).toBe(start)
  })

  it('keeps its collapsed start size through an expand while the Workbench stays open', async () => {
    await openWorkbench()
    await dragVariablesTo(440)
    await toggleVariables()
    leaveWorkbench()

    await openWorkbench()
    expect(shownWidth()).toBe(VARIABLES)
    const start = variablesPanel().defaultSize

    await toggleVariables()
    expect(screen.getByRole('button', { name: 'Variables open' })).toBeInTheDocument()
    expect(variablesPanel().defaultSize).toBe(start)
  })
})

describe('WorkbenchShell - only a drag writes the Variable Manager width (REQ-5.2.1.50)', () => {
  it('an opened palette narrows it on screen only; the closed palette gives the dragged width back', async () => {
    await openWorkbench()
    await dragVariablesTo(700)
    expect(shownWidth()).toBe(700)
    expect(keptWidth()).toBe(700)

    await layout.setWidth(BESIDE_OPEN_PALETTE)

    expect(keptWidth()).toBe(700)
    // As far as it must: 60% of the area beside the open palette.
    expect(Math.abs(shownWidth() - 0.6 * BESIDE_OPEN_PALETTE)).toBeLessThanOrEqual(1)

    await layout.setWidth(BESIDE_CLOSED_PALETTE)

    expect(shownWidth()).toBe(700)
    expect(keptWidth()).toBe(700)
  })

  it('a smaller window leaves the kept width, which shows again after leaving and returning', async () => {
    await openWorkbench()
    await dragVariablesTo(600)
    expect(keptWidth()).toBe(600)

    await layout.setWidth(800)
    expect(keptWidth()).toBe(600)
    leaveWorkbench()

    await layout.setWidth(BESIDE_CLOSED_PALETTE)
    await openWorkbench()
    expect(shownWidth()).toBe(600)
  })

  it('an arrow key on the focused handle resizes it and the new width is kept', async () => {
    await openWorkbench()
    const handle = screen.getByTestId('variable-manager-resize-handle')
    act(() => handle.focus())
    expect(handle).toHaveFocus()

    await userEvent.keyboard('{ArrowLeft}')
    await layout.settle()
    const wider = shownWidth()
    expect(wider).toBeGreaterThan(320)
    expect(keptWidth()).toBe(wider)

    await userEvent.keyboard('{ArrowLeft}{ArrowRight}{ArrowRight}')
    await layout.settle()
    const narrower = shownWidth()
    expect(narrower).toBeLessThan(wider)
    leaveWorkbench()

    await openWorkbench()
    expect(shownWidth()).toBe(narrower)
  })

  it('a resized window keeps nothing before the first drag', async () => {
    await openWorkbench()
    expect(shownWidth()).toBe(320)

    await layout.setWidth(900)

    expect(keptWidth()).toBeUndefined()
  })
})

describe('WorkbenchShell - Variable Manager collapsed state kept (REQ-5.2.1.50)', () => {
  it('stays collapsed after leaving the Workbench and returning, then expands to the kept width', async () => {
    await openWorkbench()
    await dragVariablesTo(440)
    await toggleVariables()
    leaveWorkbench()

    await openWorkbench()

    expect(screen.getByRole('button', { name: 'Variables collapsed' })).toBeInTheDocument()
    await toggleVariables()
    expect(shownWidth()).toBe(440)
  })

  it('stays collapsed and keeps its width when it briefly reads wider while the Workbench resizes', async () => {
    await openWorkbench()
    await dragVariablesTo(460)
    await toggleVariables()
    expect(screen.getByRole('button', { name: 'Variables collapsed' })).toBeInTheDocument()
    expect(keptWidth()).toBe(460)

    for (const pixels of [70, 110, 150]) await reportVariables(pixels)

    expect(screen.getByRole('button', { name: 'Variables collapsed' })).toBeInTheDocument()
    expect(useLayoutSessionStore.getState().values['workbench.variable-manager.collapsed']).toBe(true)
    expect(keptWidth()).toBe(460)
    await toggleVariables()
    expect(shownWidth()).toBe(460)
  })
})

describe('WorkbenchShell - Variable Manager drag handle', () => {
  it('is a separator named "Resize Variable Manager" while the Variable Manager is open', async () => {
    await openWorkbench()
    expect(shownWidth()).toBe(320)

    const handle = screen.getByRole('separator', { name: 'Resize Variable Manager' })
    await layout.drag(handle, { x: -100 })

    expect(shownWidth()).toBe(420)
  })
})
