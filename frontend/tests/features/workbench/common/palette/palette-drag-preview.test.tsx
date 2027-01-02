/** WAVE draws the Block card while it is dragged from the palette, in place of the browser's drag image (REQ-3.1.1.1). */

import { describe, it, expect, vi, afterEach } from 'vitest'
import { Profiler } from 'react'
import { act, createEvent, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { PalettePanel } from '@/features/workbench/common/palette'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'

function makeDataTransfer() {
  return {
    effectAllowed: '',
    dropEffect: 'none',
    types: [] as string[],
    setData: vi.fn(),
    getData: vi.fn(() => ''),
    setDragImage: vi.fn(),
  }
}

function preview(): HTMLElement | null {
  return screen.queryByTestId('palette-drag-preview')
}

function startDrag(source: HTMLElement) {
  const dataTransfer = makeDataTransfer()
  act(() => {
    fireEvent.dragStart(source, { dataTransfer, clientX: 400, clientY: 300 })
  })
  return dataTransfer
}

/** jsdom has no DragEvent, so the pointer position is set on the event by hand. */
function fireDragAt(
  target: HTMLElement,
  type: 'dragStart' | 'dragOver',
  clientX: number,
  clientY: number,
  dataTransfer?: ReturnType<typeof makeDataTransfer>,
) {
  const event = createEvent[type](target, dataTransfer ? { dataTransfer } : {})
  Object.defineProperties(event, { clientX: { value: clientX }, clientY: { value: clientY } })
  fireEvent(target, event)
}

interface PaletteSource {
  name: string
  collapsed: boolean
  /** Opens the part of the palette that shows the source. */
  open: (user: ReturnType<typeof userEvent.setup>) => Promise<void>
  testId: string
  blockName?: string
}

const SOURCES: PaletteSource[] = [
  {
    name: 'a list item',
    collapsed: false,
    open: async (user) => {
      await user.type(screen.getByTestId('palette-search-input'), 'Helm Upgrade')
    },
    testId: 'palette-item-helm-upgrade',
    blockName: 'Helm Upgrade',
  },
  {
    name: 'a control grid item',
    collapsed: true,
    open: async (user) => {
      await user.click(screen.getByTestId('palette-icon-controls'))
    },
    testId: 'flyout-item-delay',
    blockName: 'Delay',
  },
  {
    name: 'a plugin grid item',
    collapsed: true,
    open: async (user) => {
      await user.click(screen.getByTestId('palette-icon-plugins'))
    },
    testId: 'flyout-item-helm-rollback',
    blockName: 'Helm Rollback',
  },
  {
    name: 'New Function in the expanded palette',
    collapsed: false,
    open: async () => {},
    testId: 'palette-new-block-button',
  },
  {
    name: 'the collapsed rail New Function button',
    collapsed: true,
    open: async () => {},
    testId: 'palette-icon-add',
  },
]

/** The palette as the Workbench shows it, opened to the source. */
async function renderSource(source: PaletteSource) {
  const user = userEvent.setup()
  render(<PalettePanel collapsed={source.collapsed} />)
  await source.open(user)
  return screen.getByTestId(source.testId)
}

describe('Palette drag preview (REQ-3.1.1.1)', () => {
  afterEach(() => {
    act(() => {
      globalThis.dispatchEvent(new Event('dragend'))
      globalThis.dispatchEvent(new Event('drop'))
    })
  })

  it.each(SOURCES)('hides the browser drag image and shows the decorative preview for $name', async (source) => {
    const dragged = await renderSource(source)
    expect(dragged).toHaveAttribute('draggable', 'true')
    expect(preview()).toBeNull()

    const dataTransfer = startDrag(dragged)

    expect(dataTransfer.setDragImage).toHaveBeenCalledTimes(1)
    expect(preview()).not.toBeNull()
    expect(preview()).toHaveAttribute('aria-hidden', 'true')
    if (source.blockName) expect(preview()).toHaveTextContent(source.blockName)
  })

  it.each(SOURCES)('clears the preview when the drag from $name ends', async (source) => {
    const dragged = await renderSource(source)
    startDrag(dragged)
    expect(preview()).not.toBeNull()

    act(() => {
      fireEvent.dragEnd(dragged)
    })

    expect(preview()).toBeNull()
  })

  it('shows the preview while the Test holds a variable', async () => {
    useWorkflowStore.setState({
      variables: [{ id: 'v1', name: 'base_url', value: 'http://shop.lab', type: 'string' }],
    })
    const dragged = await renderSource(SOURCES[1])

    startDrag(dragged)

    expect(preview()).toHaveTextContent('Delay')
    act(() => useWorkflowStore.setState({ variables: [] }))
  })

  it('clears the preview on a drop, even when the palette source is gone by then', async () => {
    const user = userEvent.setup()
    const dragged = await renderSource(SOURCES[1])
    startDrag(dragged)
    expect(preview()).not.toBeNull()

    await user.keyboard('{Escape}')
    expect(screen.queryByTestId('flyout-item-delay')).toBeNull()

    act(() => {
      fireEvent.drop(document.body)
    })

    expect(preview()).toBeNull()
  })

  it('follows the pointer while the drag passes over the page, and stays gone once the drag ended', async () => {
    const dragged = await renderSource(SOURCES[0])
    act(() => {
      fireDragAt(dragged, 'dragStart', 400, 300, makeDataTransfer())
    })
    expect(preview()?.style.transform).toContain('translate(400px, 300px)')

    act(() => {
      fireDragAt(document.body, 'dragOver', 520, 360)
    })
    expect(preview()?.style.transform).toContain('translate(520px, 360px)')

    act(() => {
      fireEvent.dragEnd(dragged)
    })
    expect(preview()).toBeNull()

    act(() => {
      fireDragAt(document.body, 'dragOver', 600, 400)
    })
    expect(preview()).toBeNull()
  })

  it('draws nothing again for a dragover at the pointer position it already shows, nor for one after the drag ended', async () => {
    const user = userEvent.setup()
    const commits = vi.fn()
    render(
      <Profiler id="palette" onRender={commits}>
        <PalettePanel collapsed={false} />
      </Profiler>,
    )
    await user.type(screen.getByTestId('palette-search-input'), 'Helm Upgrade')
    const dragged = screen.getByTestId('palette-item-helm-upgrade')
    act(() => {
      fireDragAt(dragged, 'dragStart', 400, 300, makeDataTransfer())
    })
    act(() => {
      fireDragAt(document.body, 'dragOver', 520, 360)
    })
    expect(preview()?.style.transform).toContain('translate(520px, 360px)')
    commits.mockClear()

    act(() => {
      fireDragAt(document.body, 'dragOver', 520, 360)
    })
    expect(commits).not.toHaveBeenCalled()
    expect(preview()?.style.transform).toContain('translate(520px, 360px)')

    act(() => {
      fireDragAt(document.body, 'dragOver', 530, 370)
    })
    expect(commits).toHaveBeenCalled()
    expect(preview()?.style.transform).toContain('translate(530px, 370px)')

    // A dragover that lands after the drag ended, before the listener is gone, keeps the preview away.
    act(() => {
      fireEvent.dragEnd(dragged)
      fireDragAt(document.body, 'dragOver', 600, 400)
    })
    expect(preview()).toBeNull()
  })

  it.each([
    ['Helm Upgrade', 'palette-item-helm-upgrade', true, 2],
    ['Halt', 'palette-item-halt', false, 1],
  ])('draws the landed %s card: its status bar, its handles and the muted icon of an unconnected Block', async (name, testId, misconfigured, handles) => {
    const user = userEvent.setup()
    render(<PalettePanel collapsed={false} />)
    await user.type(screen.getByTestId('palette-search-input'), name)

    startDrag(screen.getByTestId(testId))

    const card = preview() as HTMLElement
    expect(card).toHaveTextContent(name)
    expect(card.querySelector('svg.lucide-triangle-alert') !== null).toBe(misconfigured)
    expect(card.querySelector('svg.lucide-settings')).not.toBeNull()
    expect(card.querySelector('svg.lucide-ellipsis-vertical')).not.toBeNull()
    expect(card.querySelectorAll('span.rounded-full.bg-zinc-600')).toHaveLength(handles)
    expect(card.querySelector('svg.lucide-chevron-down') !== null).toBe(handles === 2)
    expect(card.querySelector('svg.w-6.h-6')).toHaveClass('text-muted-foreground')
    expect(screen.getAllByText(name).find((el) => card.contains(el))).toHaveClass('text-muted-foreground')
  })

  it('draws the Note preview at the Note width', async () => {
    const user = userEvent.setup()
    render(<PalettePanel collapsed={false} />)
    await user.type(screen.getByTestId('palette-search-input'), 'Note')
    const note = screen.getByTestId('palette-item-note')

    startDrag(note)

    expect(preview()).toHaveTextContent('Note')
    expect(preview()?.style.width).toBe('120px')
  })
})
