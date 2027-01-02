// WorkbenchShell: the Console height and open state kept for the browser session (REQ-5.2.1.50, SHELL-9).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { WorkbenchShell, type PanelSlotProps } from '@/features/workbench/common/shell'
import { useLayoutSessionStore } from '@/stores/layout-session-store'
import { installPanelLayout, type PanelLayout } from '../../../utils/panel-layout'

const COLLAPSED = 48
const WINDOW_HEIGHT = 800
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

async function openWorkbench(mode: 'live' | 'history' = 'live') {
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

const consoleButton = () => screen.getByRole('button', { name: /^Console/ })
const shownHeight = () => Math.round(consoleButton().offsetHeight)

async function toggleConsole() {
  act(() => consoleButton().click())
  await layout.settle()
}

async function dragConsoleTo(pixels: number) {
  await layout.drag(screen.getByTestId('console-resize-handle'), { y: shownHeight() - pixels })
}

beforeEach(() => {
  layout = installPanelLayout({ width: 1216, height: WINDOW_HEIGHT })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('WorkbenchShell - Console kept (REQ-5.2.1.50)', () => {
  it('a new tab starts with the Console closed, which opens at 200 px', async () => {
    await openWorkbench()

    expect(shownHeight()).toBe(COLLAPSED)
    expect(screen.getByRole('button', { name: 'Console collapsed' })).toBeInTheDocument()

    await toggleConsole()

    expect(screen.getByRole('button', { name: 'Console open' })).toBeInTheDocument()
    expect(shownHeight()).toBe(200)
  })

  it('is open again at its height after leaving and returning', async () => {
    await openWorkbench()
    await toggleConsole()
    expect(shownHeight()).toBe(200)
    await dragConsoleTo(330)
    expect(shownHeight()).toBe(330)
    cleanup()

    await openWorkbench()

    expect(screen.getByRole('button', { name: 'Console open' })).toBeInTheDocument()
    expect(shownHeight()).toBe(330)
  })

  it('an arrow key on the focused handle resizes it and the new height is kept', async () => {
    await openWorkbench()
    await toggleConsole()
    const handle = screen.getByTestId('console-resize-handle')
    act(() => handle.focus())
    expect(handle).toHaveFocus()

    await userEvent.keyboard('{ArrowUp}')
    await layout.settle()
    const taller = shownHeight()
    expect(taller).toBeGreaterThan(200)
    cleanup()

    await openWorkbench()
    expect(shownHeight()).toBe(taller)
  })

  it('opens at the height last dragged after a collapse, and after a return while closed', async () => {
    await openWorkbench()
    await toggleConsole()
    await dragConsoleTo(330)
    expect(shownHeight()).toBe(330)

    await toggleConsole()
    expect(shownHeight()).toBe(COLLAPSED)
    await toggleConsole()
    expect(shownHeight()).toBe(330)

    await toggleConsole()
    cleanup()
    await openWorkbench()
    expect(screen.getByRole('button', { name: 'Console collapsed' })).toBeInTheDocument()
    await toggleConsole()
    expect(shownHeight()).toBe(330)
  })

  it('is open again at its height after a page load in the same tab', async () => {
    await openWorkbench()
    await toggleConsole()
    await dragConsoleTo(260)
    expect(shownHeight()).toBe(260)
    cleanup()
    const kept = sessionStorage.getItem('wave-layout-session')
    expect(kept).not.toBeNull()

    useLayoutSessionStore.setState({ values: {} })
    sessionStorage.setItem('wave-layout-session', kept!)
    await act(async () => {
      await useLayoutSessionStore.persist.rehydrate()
    })
    await openWorkbench()

    expect(shownHeight()).toBe(260)
  })

  it('keeps one Console state for the live and the history Workbench', async () => {
    await openWorkbench('live')
    await toggleConsole()
    expect(shownHeight()).toBe(200)
    cleanup()

    await openWorkbench('history')

    expect(screen.getByRole('button', { name: 'Console open' })).toBeInTheDocument()
  })

  it('a smaller window cuts the height to its limit on screen and leaves the kept height', async () => {
    await openWorkbench()
    await toggleConsole()
    await dragConsoleTo(450)
    expect(shownHeight()).toBe(450)

    await layout.setHeight(500)
    // The Console takes at most 60% of the window's panel area.
    expect(shownHeight()).toBeLessThanOrEqual(300)
    cleanup()

    await layout.setHeight(WINDOW_HEIGHT)
    await openWorkbench()
    expect(shownHeight()).toBe(450)
  })

  it.each([840, 1000, 1500])('closed, it stays closed when the window grows to %i px, and then opens at 200 px', async (height) => {
    await openWorkbench()
    expect(shownHeight()).toBe(COLLAPSED)

    await layout.setHeight(height)
    expect(screen.getByRole('button', { name: 'Console collapsed' })).toBeInTheDocument()
    expect(shownHeight()).toBe(COLLAPSED)

    await toggleConsole()
    expect(screen.getByRole('button', { name: 'Console open' })).toBeInTheDocument()
    expect(shownHeight()).toBe(200)
  })

  it('closed after a drag, it stays closed in a smaller and a taller window, and then opens at its kept height', async () => {
    await openWorkbench()
    await toggleConsole()
    await dragConsoleTo(330)
    await toggleConsole()
    expect(shownHeight()).toBe(COLLAPSED)

    for (const height of [600, 1000]) {
      await layout.setHeight(height)
      expect(screen.getByRole('button', { name: 'Console collapsed' })).toBeInTheDocument()
      expect(shownHeight()).toBe(COLLAPSED)
    }

    await toggleConsole()
    expect(screen.getByRole('button', { name: 'Console open' })).toBeInTheDocument()
    expect(shownHeight()).toBe(330)
  })

  it('a low open Console keeps its height in a smaller and a taller window, and a drag down still closes it', async () => {
    await openWorkbench()
    await toggleConsole()
    await dragConsoleTo(120)
    expect(shownHeight()).toBe(120)

    for (const height of [400, 1500]) {
      await layout.setHeight(height)
      expect(screen.getByRole('button', { name: 'Console open' })).toBeInTheDocument()
      expect(shownHeight()).toBe(120)
    }

    await dragConsoleTo(20)
    expect(screen.getByRole('button', { name: 'Console collapsed' })).toBeInTheDocument()
    expect(shownHeight()).toBe(COLLAPSED)
  })
})

describe('WorkbenchShell - Console drag handle', () => {
  it('is a separator named "Resize Console" once the Console is open', async () => {
    await openWorkbench()
    await toggleConsole()
    expect(screen.getByRole('button', { name: 'Console open' })).toBeInTheDocument()

    const handle = screen.getByRole('separator', { name: 'Resize Console' })
    await layout.drag(handle, { y: -100 })

    expect(shownHeight()).toBe(300)
  })
})
