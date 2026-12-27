/**
 * The one WAVE tooltip (SHELL-7, REQ-5.2.1.17).
 *
 * A call site chooses only the delay, the side/align, the wide variant, and whether there
 * is content at all; surface, arrow, stacking, Escape, close-on-leave and
 * not-shown-on-touch are fixed here and are not per-site options.
 */

import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest'
import * as React from 'react'
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react'

const viewportHook = vi.hoisted(() => ({ useViewport: vi.fn() }))

vi.mock('@/hooks/use-viewport', () => viewportHook)

import { useViewport } from '@/hooks/use-viewport'
import * as tooltipModule from '@/components/ui/tooltip'
import {
  ConditionalTooltip,
  DISABLED_TOOLTIP_DELAY_MS,
  ENABLED_TOOLTIP_DELAY_MS,
} from '@/components/ui/tooltip'
import { Kbd } from '@/components/ui/kbd'
import userEvent from '@testing-library/user-event'
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

function popup(): HTMLElement | null {
  return document.querySelector('[data-slot="tooltip-content"]')
}

function trigger(): HTMLElement {
  return screen.getByTestId('trigger')
}

function renderTooltip(props: Partial<React.ComponentProps<typeof ConditionalTooltip>> = {}) {
  return render(
    <ConditionalTooltip content="Configure" {...props}>
      <button data-testid="trigger" type="button">
        go
      </button>
    </ConditionalTooltip>,
  )
}

const nativeMatches = Element.prototype.matches
let matchesSpy: MockInstance<Element['matches']> | undefined

/** Answer `:focus-visible` as the browser would: true after Tab, false for focus handed back by code after a click. */
function focusVisibleWhen(visible: (el: Element) => boolean): void {
  matchesSpy = vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector: string) {
    return selector === ':focus-visible' ? visible(this) : nativeMatches.call(this, selector)
  })
}

function focus(target: HTMLElement): void {
  act(() => {
    fireEvent.focus(target)
  })
}

/** Keyboard focus opens the hint without waiting out the hover delay. */
function revealByFocus(): void {
  focusVisibleWhen(() => true)
  focus(trigger())
}

function hover(): void {
  act(() => {
    fireEvent.pointerEnter(trigger(), { pointerType: 'mouse' })
    fireEvent.pointerMove(trigger(), { pointerType: 'mouse' })
  })
}

function setTouchPoints(value: number): void {
  Object.defineProperty(navigator, 'maxTouchPoints', {
    configurable: true,
    writable: true,
    value,
  })
}

beforeEach(() => {
  vi.mocked(useViewport).mockClear()
})

afterEach(() => {
  matchesSpy?.mockRestore()
  matchesSpy = undefined
})

describe('ConditionalTooltip - empty content passthrough', () => {
  it('renders children unchanged when content is undefined', () => {
    renderTooltip({ content: undefined })
    expect(trigger()).toBeInTheDocument()
    expect(popup()).toBeNull()
  })

  it('renders children unchanged when content is null', () => {
    renderTooltip({ content: null })
    expect(trigger()).toBeInTheDocument()
  })

  it('renders children unchanged when content is the empty string', () => {
    renderTooltip({ content: '' })
    expect(trigger()).toBeInTheDocument()
  })
})

describe('ConditionalTooltip - reveal', () => {
  it('shows the hint on keyboard focus', () => {
    renderTooltip()

    revealByFocus()

    expect(popup()).toBeInTheDocument()
    expect(popup()).toHaveTextContent('Configure')
  })

  it('carries the slot marker the shared key badge styles against', () => {
    renderTooltip({
      content: (
        <span>
          Configure <Kbd>Enter</Kbd>
        </span>
      ),
    })

    revealByFocus()

    expect(popup()).toHaveAttribute('data-slot', 'tooltip-content')
    expect(popup()?.querySelector('[data-slot="kbd"]')).toBeInTheDocument()
  })

  it('anchors where the call site asks', () => {
    renderTooltip({ side: 'bottom' })

    revealByFocus()

    expect(popup()).toHaveAttribute('data-side', 'bottom')
  })

  it('defaults to the top side', () => {
    renderTooltip()

    revealByFocus()

    expect(popup()).toHaveAttribute('data-side', 'top')
  })

  it('draws an arrow pointing at the trigger', () => {
    renderTooltip()

    revealByFocus()

    expect(document.querySelector('[data-slot="tooltip-arrow"]')).toBeInTheDocument()
  })
})

describe('ConditionalTooltip - focus from the keyboard only (SHELL-7b)', () => {
  it('shows no hint when code hands focus back to the trigger after a mouse action', () => {
    renderTooltip()
    focusVisibleWhen(() => false)

    focus(trigger())

    expect(popup()).toBeNull()
  })

  it('reports no open request for focus handed back by code', () => {
    const onOpenChange = vi.fn()
    renderTooltip({ onOpenChange })
    focusVisibleWhen(() => false)

    focus(trigger())

    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('reads keyboard focus off the focused control inside a wrapper trigger', () => {
    render(
      <ConditionalTooltip content="Held on">
        <div data-testid="row">
          <button data-testid="box" type="button">
            box
          </button>
        </div>
      </ConditionalTooltip>,
    )
    const box = screen.getByTestId('box')
    focusVisibleWhen((el) => el === box)

    focus(box)

    expect(popup()).toHaveTextContent('Held on')
  })

  it('still opens on hover after focus came back without the hint', () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      renderTooltip()
      focusVisibleWhen(() => false)
      focus(trigger())

      hover()
      act(() => {
        vi.advanceTimersByTime(ENABLED_TOOLTIP_DELAY_MS + 1)
      })

      expect(popup()).toHaveTextContent('Configure')
    } finally {
      vi.useRealTimers()
    }
  })
})

/** A hint trigger that opens a window of one kind; the window takes focus while open. */
function WindowOpener({ kind }: Readonly<{ kind: 'dialog' | 'popover' }>) {
  const [open, setOpen] = React.useState(false)
  const button = (
    <button data-testid="trigger" type="button" onClick={() => setOpen(true)}>
      go
    </button>
  )
  if (kind === 'dialog') {
    return (
      <Dialog open={open} onOpenChange={setOpen}>
        <ConditionalTooltip content="Configure">
          <DialogTrigger asChild>{button}</DialogTrigger>
        </ConditionalTooltip>
        <DialogContent>
          <DialogTitle>Edit value</DialogTitle>
          <DialogDescription>Window</DialogDescription>
        </DialogContent>
      </Dialog>
    )
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <ConditionalTooltip content="Configure">
        <PopoverTrigger asChild>{button}</PopoverTrigger>
      </ConditionalTooltip>
      <PopoverContent>Window</PopoverContent>
    </Popover>
  )
}

describe('ConditionalTooltip - focus a closing window hands back (SHELL-7b)', () => {
  it.each(['dialog', 'popover'] as const)(
    'shows no hint when Escape closes a %s and focus returns to its trigger, and a Tab back still opens it',
    async (kind) => {
      const user = userEvent.setup()
      render(
        <>
          <WindowOpener kind={kind} />
          <button data-testid="elsewhere" type="button">
            elsewhere
          </button>
        </>,
      )
      focusVisibleWhen(() => false)
      await user.click(trigger())
      expect(await screen.findByRole('dialog')).toBeInTheDocument()
      expect(trigger()).not.toHaveFocus()

      // Escape is a key press, so the browser marks the returned focus as keyboard focus.
      matchesSpy?.mockRestore()
      focusVisibleWhen(() => true)
      await user.keyboard('{Escape}')

      await waitFor(() => {
        expect(trigger()).toHaveFocus()
      })
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(popup()).toBeNull()

      act(() => {
        screen.getByTestId('elsewhere').focus()
      })
      act(() => {
        trigger().focus()
      })
      expect(popup()).toHaveTextContent('Configure')
    },
  )

  it('opens the hint on a Tab onto another control after a closing window left focus on the page body', () => {
    function Page({ withWindow }: Readonly<{ withWindow: boolean }>) {
      return (
        <>
          {withWindow && (
            <>
              <button data-testid="opener" type="button">
                open
              </button>
              <div role="dialog">
                <button data-testid="inside" type="button">
                  inside
                </button>
              </div>
            </>
          )}
          <ConditionalTooltip content="Configure">
            <button data-testid="trigger" type="button">
              go
            </button>
          </ConditionalTooltip>
        </>
      )
    }
    const { rerender } = render(<Page withWindow />)
    act(() => {
      screen.getByTestId('opener').focus()
    })
    act(() => {
      screen.getByTestId('inside').focus()
    })

    rerender(<Page withWindow={false} />)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(document.body)

    fireEvent.keyDown(document, { key: 'Tab' })
    focusVisibleWhen(() => true)
    act(() => {
      trigger().focus()
    })

    expect(popup()).toHaveTextContent('Configure')
  })
})

describe('ConditionalTooltip - surface (SHELL-7)', () => {
  it('sits on the menu surface rather than the primary accent', () => {
    renderTooltip()

    revealByFocus()

    const className = popup()?.className ?? ''
    expect(className).toContain('bg-popover')
    expect(className).not.toContain('bg-primary')
    expect(className).not.toContain('bg-foreground')
  })

  it('is outlined and lifted off the page', () => {
    renderTooltip()

    revealByFocus()

    const className = popup()?.className ?? ''
    expect(className).toContain('border')
    expect(className).toContain('shadow-md')
  })

  it('keeps long copy on one line by default', () => {
    renderTooltip()

    revealByFocus()

    expect(popup()?.className).toContain('whitespace-nowrap')
  })

  it('wraps and caps the width in the wide variant', () => {
    renderTooltip({ wide: true })

    revealByFocus()

    const className = popup()?.className ?? ''
    expect(className).toContain('whitespace-normal')
    expect(className).not.toContain('whitespace-nowrap')
  })

  it('caps the fixed wide variant at 26rem whatever the screen width', () => {
    renderTooltip({ wide: 'fixed' })

    revealByFocus()

    const className = popup()?.className ?? ''
    expect(className).toContain('max-w-[26rem]')
    expect(className).toContain('whitespace-normal')
    expect(className).not.toContain('max-w-[30vw]')
  })
})

describe('ConditionalTooltip - timing', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('waits out the standard delay on hover', () => {
    renderTooltip()

    hover()
    act(() => {
      vi.advanceTimersByTime(ENABLED_TOOLTIP_DELAY_MS - 1)
    })
    expect(popup()).toBeNull()

    act(() => {
      vi.advanceTimersByTime(2)
    })
    expect(popup()).toBeInTheDocument()
  })

  it('answers faster for a control whose click does nothing', () => {
    renderTooltip({ disabled: true })

    hover()
    act(() => {
      vi.advanceTimersByTime(DISABLED_TOOLTIP_DELAY_MS + 1)
    })

    expect(popup()).toBeInTheDocument()
  })

  it('honors an explicit delay override', () => {
    renderTooltip({ delayMs: 0 })

    hover()
    act(() => {
      vi.advanceTimersByTime(1)
    })

    expect(popup()).toBeInTheDocument()
  })

  it('keeps the two shared timings distinct', () => {
    expect(DISABLED_TOOLTIP_DELAY_MS).toBeLessThan(ENABLED_TOOLTIP_DELAY_MS)
  })
})

describe('ConditionalTooltip - dismissal', () => {
  it('closes on Escape', async () => {
    renderTooltip()
    revealByFocus()
    expect(popup()).toBeInTheDocument()

    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' })
    })

    expect(popup()).toBeNull()
  })

  it('closes when the pointer leaves the trigger', () => {
    renderTooltip()
    revealByFocus()
    expect(popup()).toBeInTheDocument()

    act(() => {
      fireEvent.pointerLeave(trigger(), { pointerType: 'mouse' })
      fireEvent.blur(trigger())
    })

    expect(popup()).toBeNull()
  })
})

describe('ConditionalTooltip - opened by code (FIELD-2, FIELD-6)', () => {
  it('shows the hint when open is true, with no hover or focus', () => {
    renderTooltip({ open: true })

    expect(popup()).toBeInTheDocument()
    expect(screen.getByRole('tooltip')).toHaveTextContent(/^Configure$/)
  })

  it('hides the hint again when open turns false', () => {
    const view = renderTooltip({ open: true })
    expect(popup()).toBeInTheDocument()

    view.rerender(
      <ConditionalTooltip content="Configure" open={false}>
        <button data-testid="trigger" type="button">
          go
        </button>
      </ConditionalTooltip>,
    )

    expect(popup()).toBeNull()
  })

  it('stays hidden on focus while open is false, and reports the request', () => {
    const onOpenChange = vi.fn()
    renderTooltip({ open: false, onOpenChange })

    revealByFocus()

    expect(popup()).toBeNull()
    expect(onOpenChange).toHaveBeenCalledWith(true)
  })

  it('reports a close on Escape while open is true', () => {
    const onOpenChange = vi.fn()
    renderTooltip({ open: true, onOpenChange })

    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' })
    })

    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('reports a close when the pointer leaves while open is true', () => {
    const onOpenChange = vi.fn()
    renderTooltip({ open: true, onOpenChange })

    act(() => {
      fireEvent.pointerLeave(trigger(), { pointerType: 'mouse' })
    })

    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('keeps the call site side when opened by code', () => {
    renderTooltip({ open: true, side: 'bottom' })

    expect(popup()).toHaveAttribute('data-side', 'bottom')
  })

  it('renders the bare trigger for empty content even when open is true', () => {
    renderTooltip({ content: '', open: true })

    expect(trigger()).toBeInTheDocument()
    expect(popup()).toBeNull()
  })
})

describe('ConditionalTooltip - hover with open left unset', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('still opens after the standard delay and reports through onOpenChange', () => {
    const onOpenChange = vi.fn()
    renderTooltip({ onOpenChange })

    hover()
    act(() => {
      vi.advanceTimersByTime(ENABLED_TOOLTIP_DELAY_MS + 1)
    })

    expect(popup()).toBeInTheDocument()
    expect(onOpenChange).toHaveBeenCalledWith(true)
  })
})

describe('ConditionalTooltip - touch (REQ-5.2.1.17, SHELL-7b)', () => {
  let originalTouchPoints: number

  beforeEach(() => {
    originalTouchPoints = navigator.maxTouchPoints
    setTouchPoints(5)
  })

  afterEach(() => {
    setTouchPoints(originalTouchPoints)
  })

  it('renders the trigger with no hint on a touch viewport', () => {
    renderTooltip()

    revealByFocus()

    expect(trigger()).toBeInTheDocument()
    expect(popup()).toBeNull()
  })

  it('offers no way to force the hint back on', () => {
    renderTooltip({ delayMs: 0 })

    hover()

    expect(popup()).toBeNull()
  })

  it('shows no hint on a touch viewport even when open is true', () => {
    renderTooltip({ open: true })

    expect(trigger()).toBeInTheDocument()
    expect(popup()).toBeNull()
  })
})

describe('ConditionalTooltip - no viewport subscription', () => {
  it('answers the touch question without instantiating the viewport hook', () => {
    renderTooltip()

    revealByFocus()

    expect(popup()).toBeInTheDocument()
    expect(vi.mocked(useViewport)).not.toHaveBeenCalled()
  })
})

describe('tooltip module surface', () => {
  const REMOVED = [
    'ResponsiveTooltip',
    'Tooltip',
    'RadixTooltipRoot',
    'TooltipTrigger',
    'TooltipContent',
  ]

  it.each(REMOVED)('does not export %s', (name) => {
    expect(name in tooltipModule).toBe(false)
  })

  it('exports the one component and its two timings', () => {
    expect(typeof tooltipModule.ConditionalTooltip).toBe('function')
    expect(typeof tooltipModule.ENABLED_TOOLTIP_DELAY_MS).toBe('number')
    expect(typeof tooltipModule.DISABLED_TOOLTIP_DELAY_MS).toBe('number')
  })
})

describe('ConditionalTooltip - a hint with a link in it', () => {
  it('stays while the pointer is on it, is reached by Tab and closes on Escape', async () => {
    const user = userEvent.setup()
    const onDownload = vi.fn()
    const link = (
      <button type="button" onClick={onDownload}>
        Download All
      </button>
    )
    const interactive = { interactive: true }
    renderTooltip({ content: link, delayMs: 0, ...interactive })
    await user.hover(trigger())
    await waitFor(() => expect(popup()).not.toBeNull())
    const inHint = () => popup()!.querySelector('button')!
    await user.hover(inHint())
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(popup()).not.toBeNull()
    await user.click(inHint())
    expect(onDownload).toHaveBeenCalledTimes(1)
    act(() => trigger().focus())
    await user.tab()
    expect(inHint()).toHaveFocus()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(popup()).toBeNull())
  })
  /** The open hint with a control in it, between its trigger and what follows it on the page. */
  async function openInteractive(content: React.ReactNode = <button type="button">Download All</button>) {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    render(
      <>
        <ConditionalTooltip content={content} interactive delayMs={0} onOpenChange={onOpenChange}>
          <button data-testid="trigger" type="button">
            go
          </button>
        </ConditionalTooltip>
        <button type="button">After</button>
      </>,
    )
    await user.hover(trigger())
    await waitFor(() => expect(popup()).not.toBeNull())
    act(() => trigger().focus())
    onOpenChange.mockClear()
    return { user, onOpenChange, control: () => popup()!.querySelector('button')! }
  }
  /** Presses a key on an element; false when the hint takes the key from the browser. */
  const leftToBrowser = (element: HTMLElement, key: string, shiftKey = false) =>
    fireEvent.keyDown(element, { key, shiftKey })

  it('takes Tab on the trigger into the hint and leaves Shift+Tab there to the browser', async () => {
    const { control } = await openInteractive()
    expect(leftToBrowser(trigger(), 'Tab', true)).toBe(true)
    expect(trigger()).toHaveFocus()
    expect(leftToBrowser(trigger(), 'Tab')).toBe(false)
    expect(control()).toHaveFocus()
  })

  it('leaves Tab on the trigger to the browser while the hint holds no control', async () => {
    await openInteractive('Copied 5 lines')
    expect(leftToBrowser(trigger(), 'Tab')).toBe(true)
    expect(trigger()).toHaveFocus()
  })

  it('goes on from the trigger on Tab from the control, back to the trigger on Shift+Tab, and ignores other keys', async () => {
    const { control, onOpenChange } = await openInteractive()
    const enter = () => act(() => control().focus())
    enter()
    expect(leftToBrowser(control(), 'a')).toBe(true)
    expect(control()).toHaveFocus()

    // The browser moves on from the focused element, so from the trigger to what follows it.
    expect(leftToBrowser(control(), 'Tab')).toBe(true)
    expect(trigger()).toHaveFocus()

    enter()
    expect(leftToBrowser(control(), 'Tab', true)).toBe(false)
    expect(trigger()).toHaveFocus()
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('reports the close on Escape from its control', async () => {
    const { user, control, onOpenChange } = await openInteractive()
    act(() => control().focus())
    await user.keyboard('{Escape}')
    expect(onOpenChange).toHaveBeenLastCalledWith(false)
    await waitFor(() => expect(popup()).toBeNull())
  })

  it('closes and reports it when the focus leaves its control for the page', async () => {
    const { control, onOpenChange } = await openInteractive()
    act(() => control().focus())
    expect(onOpenChange).not.toHaveBeenCalled()
    act(() => screen.getByRole('button', { name: 'After' }).focus())
    expect(onOpenChange).toHaveBeenLastCalledWith(false)
    await waitFor(() => expect(popup()).toBeNull())
  })

  it('closes when the focus goes from its trigger straight to another control', async () => {
    focusVisibleWhen(() => true)
    render(
      <>
        <ConditionalTooltip content={<button type="button">Download All</button>} interactive>
          <button data-testid="trigger" type="button">
            go
          </button>
        </ConditionalTooltip>
        <button type="button">After</button>
      </>,
    )
    act(() => trigger().focus())
    expect(popup()).not.toBeNull()

    act(() => screen.getByRole('button', { name: 'After' }).focus())
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus()
    await waitFor(() => expect(popup()).toBeNull())
  })

  it('stays open through a walk in and out by keyboard until the focus goes elsewhere', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    render(
      <>
        <ConditionalTooltip content={<button type="button">Download All</button>} interactive delayMs={0} onOpenChange={onOpenChange}>
          <button data-testid="trigger" type="button">
            go
          </button>
        </ConditionalTooltip>
        <button type="button">After</button>
      </>,
    )
    await user.hover(trigger())
    await waitFor(() => expect(onOpenChange).toHaveBeenLastCalledWith(true))
    const control = () => popup()!.querySelector('button')!
    act(() => trigger().focus())
    await user.keyboard('{Shift}')
    expect(trigger()).toHaveFocus()
    await user.tab()
    expect(control()).toHaveFocus()
    await user.keyboard('a')
    expect(control()).toHaveFocus()
    await user.tab({ shift: true })
    expect(trigger()).toHaveFocus()
    expect(popup()).not.toBeNull()
    await user.tab()
    expect(control()).toHaveFocus()
    act(() => screen.getByRole('button', { name: 'After' }).focus())
    await waitFor(() => expect(popup()).toBeNull())
  })
})
