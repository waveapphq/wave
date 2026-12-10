// WorkbenchShell: how the console and the Variable Manager follow their panel sizes.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import type { ReactNode, RefObject } from 'react'
import type { PanelSlotProps } from '@/features/workbench/common/shell'

type PanelSize = { inPixels: number }
interface PanelProps {
  children: ReactNode
  collapsedSize?: number
  panelRef?: RefObject<unknown>
  onResize?: (size: PanelSize, id: undefined, prev: PanelSize | undefined) => void
}

// The panels that collapse, by the size they collapse to: 48 the console, 64 the Variable Manager.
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

const CONSOLE = 48
const VARIABLES = 64
const handles = { [CONSOLE]: 'console-resize-handle', [VARIABLES]: 'variable-manager-resize-handle' }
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

async function report(panel: number, pixels: number) {
  await act(async () => {
    panels.get(panel)!.onResize!({ inPixels: pixels }, undefined, { inPixels: 500 })
  })
}

/** The size report a panel sends when it mounts: it names no size before. */
async function firstReport(panel: number, pixels: number) {
  await act(async () => {
    panels.get(panel)!.onResize!({ inPixels: pixels }, undefined, undefined)
  })
}

function handleOf(panel: typeof CONSOLE | typeof VARIABLES) {
  return screen.getByTestId(handles[panel])
}

beforeEach(() => {
  panels.clear()
  vi.clearAllMocks()
  sessionStorage.clear()
  useLayoutSessionStore.setState({ values: {} })
  render(
    <WorkbenchShell
      actionBar={null}
      breadcrumbBar={null}
      palette={null}
      canvas={null}
      renderConsole={slot('Console')}
      renderVariableManager={slot('Variables')}
    />,
  )
  for (const { panelRef } of panels.values()) panelRef!.current = panelActions
})

describe('WorkbenchShell', () => {
  it('collapses the console on the first size report and hides its handle', async () => {
    await firstReport(CONSOLE, 200)

    expect(panelActions.collapse).toHaveBeenCalledExactlyOnceWith()
    expect(screen.getByRole('button', { name: 'Console collapsed' })).toBeInTheDocument()
    expect(handleOf(CONSOLE)).not.toBeVisible()
  })

  it('shows the handle once the console is opened', () => {
    act(() => screen.getByRole('button', { name: 'Console collapsed' }).click())

    expect(screen.getByRole('button', { name: 'Console open' })).toBeInTheDocument()
    expect(panelActions.resize).toHaveBeenCalledExactlyOnceWith(200)
    expect(handleOf(CONSOLE)).toBeVisible()
  })

  it('reads 49 px as open and 48 px as collapsed', async () => {
    await report(CONSOLE, 49)
    expect(screen.getByRole('button', { name: 'Console open' })).toBeInTheDocument()
    expect(handleOf(CONSOLE)).toBeVisible()

    await report(CONSOLE, 48)
    expect(screen.getByRole('button', { name: 'Console collapsed' })).toBeInTheDocument()
    expect(handleOf(CONSOLE)).not.toBeVisible()
  })

  it('reads the variable manager from 64 and 152 px, not from the first report', async () => {
    await firstReport(VARIABLES, 64)
    expect(screen.getByRole('button', { name: 'Variables open' })).toBeInTheDocument()
    expect(handleOf(VARIABLES)).toBeVisible()

    await report(VARIABLES, 64)
    expect(screen.getByRole('button', { name: 'Variables collapsed' })).toBeInTheDocument()
    expect(handleOf(VARIABLES)).not.toBeVisible()

    await report(VARIABLES, 152)
    expect(screen.getByRole('button', { name: 'Variables open' })).toBeInTheDocument()
    expect(handleOf(VARIABLES)).toBeVisible()
  })
})
