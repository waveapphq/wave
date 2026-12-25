/**
 * DropdownMenu Component Tests (shadcn/radix)
 *
 * Tests for the shadcn DropdownMenu components including the new DropdownMenuCheckboxItem.
 */

import { useState } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuLabel,
} from '@/components/ui/dropdown-menu'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@/components/ui/context-menu'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'

describe('DropdownMenuCheckboxItem', () => {
  it('renders checkbox item with label', async () => {
    const user = userEvent.setup()

    render(
      <DropdownMenu>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuCheckboxItem checked={false}>
            Show Hidden
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )

    await user.click(screen.getByText('Open'))

    await waitFor(() => {
      expect(screen.getByRole('menuitemcheckbox')).toBeInTheDocument()
    })

    expect(screen.getByText('Show Hidden')).toBeInTheDocument()
  })

  it('shows check icon when checked', async () => {
    const user = userEvent.setup()

    render(
      <DropdownMenu>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuCheckboxItem checked={true}>
            Show Hidden
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )

    await user.click(screen.getByText('Open'))

    await waitFor(() => {
      const checkbox = screen.getByRole('menuitemcheckbox')
      expect(checkbox).toHaveAttribute('aria-checked', 'true')
    })

    // Check icon should be present (via ItemIndicator)
    expect(screen.getByRole('menuitemcheckbox').querySelector('svg')).toBeInTheDocument()
  })

  it('hides check icon when not checked', async () => {
    const user = userEvent.setup()

    render(
      <DropdownMenu>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuCheckboxItem checked={false}>
            Show Hidden
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )

    await user.click(screen.getByText('Open'))

    await waitFor(() => {
      const checkbox = screen.getByRole('menuitemcheckbox')
      expect(checkbox).toHaveAttribute('aria-checked', 'false')
    })
  })

  it('calls onCheckedChange when clicked', async () => {
    const user = userEvent.setup()
    const handleChange = vi.fn()

    render(
      <DropdownMenu>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuCheckboxItem
            checked={false}
            onCheckedChange={handleChange}
          >
            Show Hidden
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )

    await user.click(screen.getByText('Open'))

    await waitFor(() => {
      expect(screen.getByRole('menuitemcheckbox')).toBeInTheDocument()
    })

    await user.click(screen.getByRole('menuitemcheckbox'))

    expect(handleChange).toHaveBeenCalledWith(true)
  })

  it('applies custom className', async () => {
    const user = userEvent.setup()

    render(
      <DropdownMenu>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuCheckboxItem
            checked={false}
            className="custom-class"
            data-testid="checkbox-item"
          >
            Show Hidden
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )

    await user.click(screen.getByText('Open'))

    await waitFor(() => {
      expect(screen.getByTestId('checkbox-item')).toHaveClass('custom-class')
    })
  })

  it('applies default styling', async () => {
    const user = userEvent.setup()

    render(
      <DropdownMenu>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuCheckboxItem
            checked={false}
            data-testid="checkbox-item"
          >
            Show Hidden
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )

    await user.click(screen.getByText('Open'))

    await waitFor(() => {
      const item = screen.getByTestId('checkbox-item')
      expect(item).toHaveClass('relative')
      expect(item).toHaveClass('flex')
      expect(item).toHaveClass('cursor-default')
      expect(item).toHaveClass('select-none')
      expect(item).toHaveClass('items-center')
      expect(item).toHaveClass('rounded-sm')
    })
  })

  it('supports disabled state', async () => {
    const user = userEvent.setup()
    const handleChange = vi.fn()

    render(
      <DropdownMenu>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuCheckboxItem
            checked={false}
            disabled
            onCheckedChange={handleChange}
          >
            Show Hidden
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )

    await user.click(screen.getByText('Open'))

    await waitFor(() => {
      expect(screen.getByRole('menuitemcheckbox')).toBeInTheDocument()
    })

    // Try to click disabled item
    await user.click(screen.getByRole('menuitemcheckbox'))

    // onCheckedChange should not be called for disabled items
    expect(handleChange).not.toHaveBeenCalled()
  })

  it('forwards ref correctly', async () => {
    const user = userEvent.setup()
    const ref = { current: null as HTMLDivElement | null }

    render(
      <DropdownMenu>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuCheckboxItem checked={false} ref={ref}>
            Show Hidden
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )

    await user.click(screen.getByText('Open'))

    await waitFor(() => {
      expect(ref.current).toBeInstanceOf(HTMLDivElement)
    })
  })
})

describe('DropdownMenuLabel', () => {
  it('renders label text', async () => {
    const user = userEvent.setup()

    render(
      <DropdownMenu>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuLabel>Section Title</DropdownMenuLabel>
        </DropdownMenuContent>
      </DropdownMenu>
    )

    await user.click(screen.getByText('Open'))

    await waitFor(() => {
      expect(screen.getByText('Section Title')).toBeInTheDocument()
    })
  })

  it('applies default styling', async () => {
    const user = userEvent.setup()

    render(
      <DropdownMenu>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuLabel data-testid="label">Actions</DropdownMenuLabel>
        </DropdownMenuContent>
      </DropdownMenu>
    )

    await user.click(screen.getByText('Open'))

    await waitFor(() => {
      const label = screen.getByTestId('label')
      expect(label).toHaveClass('px-2')
      expect(label).toHaveClass('py-1.5')
      expect(label).toHaveClass('text-xs')
      expect(label).toHaveClass('font-medium')
    })
  })

  it('applies inset styling when inset prop is true', async () => {
    const user = userEvent.setup()

    render(
      <DropdownMenu>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuLabel data-testid="label" inset>
            Inset Label
          </DropdownMenuLabel>
        </DropdownMenuContent>
      </DropdownMenu>
    )

    await user.click(screen.getByText('Open'))

    await waitFor(() => {
      const label = screen.getByTestId('label')
      expect(label).toHaveClass('pl-8')
    })
  })

  it('applies custom className', async () => {
    const user = userEvent.setup()

    render(
      <DropdownMenu>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuLabel data-testid="label" className="custom-class">
            Custom Label
          </DropdownMenuLabel>
        </DropdownMenuContent>
      </DropdownMenu>
    )

    await user.click(screen.getByText('Open'))

    await waitFor(() => {
      expect(screen.getByTestId('label')).toHaveClass('custom-class')
    })
  })
})

const FADE_OUT = 'exit'

function DropdownWithWindow() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger>Menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={() => setOpen(true)}>Open window</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <MenuWindow open={open} onOpenChange={setOpen} />
    </>
  )
}

function RightClickWithWindow() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger>Menu</ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem onSelect={() => setOpen(true)}>Open window</ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      <MenuWindow open={open} onOpenChange={setOpen} />
    </>
  )
}

function MenuWindow(props: Readonly<{ open: boolean; onOpenChange: (open: boolean) => void }>) {
  return (
    <Dialog {...props}>
      <DialogContent>
        <DialogTitle>Window</DialogTitle>
        <DialogDescription>Opened from the menu.</DialogDescription>
        <DialogClose>Cancel</DialogClose>
      </DialogContent>
    </Dialog>
  )
}

/** The menu in the page, hidden behind a window or not. */
const fadingMenu = () => document.querySelector('[role="menu"][data-state="closed"]')

/** Picks the item: the window is open and the menu still fades out. */
async function openWindowFromMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('menuitem', { name: 'Open window' }))
  expect(await screen.findByRole('dialog', { name: 'Window' })).toBeInTheDocument()
  expect(fadingMenu()).toBeInTheDocument()
  expect(document.body.style.pointerEvents).toBe('none')
}

async function endFade() {
  await act(async () => {
    fadingMenu()?.dispatchEvent(Object.assign(new Event('animationend', { bubbles: true }), { animationName: FADE_OUT }))
  })
  expect(document.querySelector('[role="menu"]')).toBeNull()
}

describe.each([
  [
    'dropdown menu',
    DropdownWithWindow,
    (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByText('Menu')),
  ],
  [
    'right-click menu',
    RightClickWithWindow,
    async () => {
      fireEvent.contextMenu(screen.getByText('Menu'))
    },
  ],
])('page clicks after a %s opened a window', (_kind, Menu, openMenu) => {
  beforeEach(() => {
    // jsdom runs no animation, so a closed menu reports the fade that keeps it in the page.
    const computedStyle = globalThis.getComputedStyle.bind(globalThis)
    vi.spyOn(globalThis, 'getComputedStyle').mockImplementation((element, pseudo) => {
      const styles = computedStyle(element, pseudo)
      if (element.getAttribute('role') === 'menu') {
        Object.defineProperty(styles, 'animationName', {
          configurable: true,
          get: () => (element.getAttribute('data-state') === 'closed' ? FADE_OUT : 'none'),
        })
      }
      return styles
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    document.body.style.pointerEvents = ''
  })

  it('come back once the menu has faded out after the window closed', async () => {
    const user = userEvent.setup()
    render(<Menu />)
    await openMenu(user)
    await openWindowFromMenu(user)

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog', { name: 'Window' })).toBeNull()
    await endFade()

    expect(document.body.style.pointerEvents).toBe('')
  })

  it('stay locked when the menu has faded out behind the open window', async () => {
    const user = userEvent.setup()
    render(<Menu />)
    await openMenu(user)
    await openWindowFromMenu(user)

    await endFade()

    expect(screen.getByRole('dialog', { name: 'Window' })).toBeInTheDocument()
    expect(document.body.style.pointerEvents).toBe('none')
  })
})
