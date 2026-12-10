// WorkbenchShell: the Variable Manager width and collapsed state kept for the browser session (REQ-5.2.1.50, SHELL-9).

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import type { ReactNode, RefObject } from 'react'
import type { PanelSlotProps } from '@/features/workbench/common/shell'

type PanelSize = { inPixels: number }
interface PanelProps {
  children: ReactNode
  collapsedSize?: number
  defaultSize?: number | string
  panelRef?: RefObject<unknown>
  onResize?: (size: PanelSize, id: undefined, prev: PanelSize | undefined) => void
}

// The panels that collapse, by the size they collapse to: 64 is the Variable Manager.
const panels = vi.hoisted(() => new Map<number, PanelProps>())

vi.mock('@/components/ui/resizable', () => ({
  ResizablePanelGroup: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ResizablePanel: (props: PanelProps) => {
    if (props.collapsedSize !== undefined) panels.set(props.collapsedSize, props)
    return <div>{props.children}</div>
  },
  ResizableHandle: ({ id, style }: { id: string; style?: React.CSSProperties }) => (
    <div data-testid={id} style={style} />
  ),
}))

import { WorkbenchShell } from '@/features/workbench/common/shell'
import { useLayoutSessionStore } from '@/stores/layout-session-store'

const VARIABLES = 64
const panelActions = { collapse: vi.fn(), resize: vi.fn() }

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
function openWorkbench(mode: 'live' | 'history' = 'live') {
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
  for (const { panelRef } of panels.values()) panelRef!.current = panelActions
}

/** Leaves the Workbench: the shell unmounts, the tab's session store stays. */
function leaveWorkbench() {
  cleanup()
}

async function resizeVariables(pixels: number) {
  await act(async () => {
    panels.get(VARIABLES)!.onResize!({ inPixels: pixels }, undefined, { inPixels: 320 })
  })
}

function variablesPanel(): PanelProps {
  return panels.get(VARIABLES)!
}

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  useLayoutSessionStore.setState({ values: {} })
})

describe('WorkbenchShell - Variable Manager width kept (REQ-5.2.1.50)', () => {
  it('a new tab starts the Variable Manager at 320 px, expanded', () => {
    openWorkbench()

    expect(variablesPanel().defaultSize).toBe(320)
    expect(screen.getByRole('button', { name: 'Variables open' })).toBeInTheDocument()
  })

  it('starts at the width it was given after leaving the Workbench and returning', async () => {
    openWorkbench()
    expect(variablesPanel().defaultSize).toBe(320)
    await resizeVariables(450)
    leaveWorkbench()

    openWorkbench()

    expect(variablesPanel().defaultSize).toBe(450)
  })

  it('keeps one width for the live and the history Workbench', async () => {
    openWorkbench('live')
    await resizeVariables(480)
    leaveWorkbench()

    openWorkbench('history')

    expect(variablesPanel().defaultSize).toBe(480)
  })

  it('starts at the kept width after a page load in the same tab', async () => {
    openWorkbench()
    await resizeVariables(420)
    leaveWorkbench()
    const kept = sessionStorage.getItem('wave-layout-session')
    expect(kept).not.toBeNull()
    expect(kept).toContain('420')

    useLayoutSessionStore.setState({ values: {} })
    sessionStorage.setItem('wave-layout-session', kept!)
    await act(async () => {
      await useLayoutSessionStore.persist.rehydrate()
    })
    openWorkbench()

    expect(variablesPanel().defaultSize).toBe(420)
  })

  it('expanding a collapsed panel returns to the kept width, not 320 px', async () => {
    openWorkbench()
    await resizeVariables(460)

    act(() => screen.getByRole('button', { name: 'Variables open' }).click())
    expect(panelActions.collapse).toHaveBeenCalledOnce()
    await resizeVariables(64)
    act(() => screen.getByRole('button', { name: 'Variables collapsed' }).click())

    expect(panelActions.resize).toHaveBeenCalledExactlyOnceWith(460)
  })

  // A changed defaultSize registers the panel again, which ends a drag in progress.
  it('keeps its start size through a resize, a collapse and an expand while the Workbench stays open', async () => {
    openWorkbench()
    expect(variablesPanel().defaultSize).toBe(320)

    await resizeVariables(450)
    expect(sessionStorage.getItem('wave-layout-session')).toContain('450')
    expect(variablesPanel().defaultSize).toBe(320)

    act(() => screen.getByRole('button', { name: 'Variables open' }).click())
    await resizeVariables(64)
    expect(screen.getByRole('button', { name: 'Variables collapsed' })).toBeInTheDocument()
    expect(variablesPanel().defaultSize).toBe(320)

    act(() => screen.getByRole('button', { name: 'Variables collapsed' }).click())
    await resizeVariables(450)
    expect(variablesPanel().defaultSize).toBe(320)
  })

  it('keeps its collapsed start size through an expand while the Workbench stays open', async () => {
    openWorkbench()
    await resizeVariables(440)
    act(() => screen.getByRole('button', { name: 'Variables open' }).click())
    await resizeVariables(64)
    leaveWorkbench()

    openWorkbench()
    expect(variablesPanel().defaultSize).toBe(VARIABLES)

    act(() => screen.getByRole('button', { name: 'Variables collapsed' }).click())
    await resizeVariables(440)
    expect(screen.getByRole('button', { name: 'Variables open' })).toBeInTheDocument()
    expect(variablesPanel().defaultSize).toBe(VARIABLES)
  })
})

describe('WorkbenchShell - Variable Manager collapsed state kept (REQ-5.2.1.50)', () => {
  it('stays collapsed after leaving the Workbench and returning, then expands to the kept width', async () => {
    openWorkbench()
    await resizeVariables(440)
    act(() => screen.getByRole('button', { name: 'Variables open' }).click())
    await resizeVariables(64)
    leaveWorkbench()

    openWorkbench()

    expect(screen.getByRole('button', { name: 'Variables collapsed' })).toBeInTheDocument()
    act(() => screen.getByRole('button', { name: 'Variables collapsed' }).click())
    expect(panelActions.resize).toHaveBeenLastCalledWith(440)
  })

  it('stays collapsed and keeps its width when it briefly reads wider while the Workbench resizes', async () => {
    openWorkbench()
    await resizeVariables(460)
    act(() => screen.getByRole('button', { name: 'Variables open' }).click())
    await resizeVariables(64)
    expect(screen.getByRole('button', { name: 'Variables collapsed' })).toBeInTheDocument()
    expect(useLayoutSessionStore.getState().values['workbench.variable-manager.width']).toBe(460)

    for (const pixels of [70, 110, 150]) await resizeVariables(pixels)

    expect(screen.getByRole('button', { name: 'Variables collapsed' })).toBeInTheDocument()
    expect(useLayoutSessionStore.getState().values['workbench.variable-manager.collapsed']).toBe(true)
    expect(useLayoutSessionStore.getState().values['workbench.variable-manager.width']).toBe(460)
    act(() => screen.getByRole('button', { name: 'Variables collapsed' }).click())
    expect(panelActions.resize).toHaveBeenCalledExactlyOnceWith(460)
  })
})
