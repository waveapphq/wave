/** Toast card, provider, container and hook: REQ-5.2.1.6, REQ-5.2.1.7, REQ-5.2.1.19. */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fireEvent, render, screen, act, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  Toast,
  ToastProvider,
  ToastContainer,
  useToast,
} from '@/components/ui/toast'
import { setPageOpener } from '@/lib/route-utils'
import { _resetConnectionMonitor, useConnectionMonitor } from '@/services/connection-monitor'

// Helper component to access toast hook
function ToastTrigger({ variant = 'info' as const, ...props }) {
  const { toast } = useToast()
  return (
    <button
      onClick={() => toast({ variant, message: 'Test message', ...props })}
      data-testid="trigger"
    >
      Show Toast
    </button>
  )
}

describe('Toast Component', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(async () => {
    // Only run pending timers if fake timers are active
    // Wrap in act() to handle state updates from timer callbacks
    try {
      await act(async () => {
        vi.runOnlyPendingTimers()
      })
    } catch {
      // Timers not mocked (test used vi.useRealTimers())
    }
    vi.useRealTimers()
  })

  describe('Basic Rendering', () => {
    it('renders toast with message', () => {
      render(
        <Toast
          id="test-1"
          message="Operation successful"
          variant="success"
          onDismiss={() => {}}
        />
      )
      expect(screen.getByText('Operation successful')).toBeInTheDocument()
    })

    it('renders with role="status" for non-critical notifications', () => {
      render(
        <Toast
          id="test-1"
          message="Info message"
          variant="info"
          onDismiss={() => {}}
        />
      )
      expect(screen.getByRole('status')).toBeInTheDocument()
    })

    it('renders with role="alert" for error notifications', () => {
      render(
        <Toast
          id="test-1"
          message="Error message"
          variant="error"
          onDismiss={() => {}}
        />
      )
      expect(screen.getByRole('alert')).toBeInTheDocument()
    })

    it('applies base toast class', () => {
      render(
        <Toast
          id="test-1"
          message="Message"
          variant="info"
          onDismiss={() => {}}
          data-testid="toast"
        />
      )
      expect(screen.getByTestId('toast')).toHaveClass('toast')
    })
  })

  describe('Variants', () => {
    it('applies success variant styles', () => {
      render(
        <Toast
          id="test-1"
          message="Success"
          variant="success"
          onDismiss={() => {}}
          data-testid="toast"
        />
      )
      expect(screen.getByTestId('toast')).toHaveClass('toast-success')
    })

    it('applies error variant styles', () => {
      render(
        <Toast
          id="test-1"
          message="Error"
          variant="error"
          onDismiss={() => {}}
          data-testid="toast"
        />
      )
      expect(screen.getByTestId('toast')).toHaveClass('toast-error')
    })

    it('applies warning variant styles', () => {
      render(
        <Toast
          id="test-1"
          message="Warning"
          variant="warning"
          onDismiss={() => {}}
          data-testid="toast"
        />
      )
      expect(screen.getByTestId('toast')).toHaveClass('toast-warning')
    })

    it('applies info variant styles', () => {
      render(
        <Toast
          id="test-1"
          message="Info"
          variant="info"
          onDismiss={() => {}}
          data-testid="toast"
        />
      )
      expect(screen.getByTestId('toast')).toHaveClass('toast-info')
    })
  })

  describe('Icons', () => {
    it('renders CheckCircle icon for success variant', () => {
      render(
        <Toast
          id="test-1"
          message="Success"
          variant="success"
          onDismiss={() => {}}
        />
      )
      expect(document.querySelector('[data-toast-icon="success"]')).toBeInTheDocument()
    })

    it('renders AlertCircle icon for error variant', () => {
      render(
        <Toast
          id="test-1"
          message="Error"
          variant="error"
          onDismiss={() => {}}
        />
      )
      expect(document.querySelector('[data-toast-icon="error"]')).toBeInTheDocument()
    })

    it('renders AlertTriangle icon for warning variant', () => {
      render(
        <Toast
          id="test-1"
          message="Warning"
          variant="warning"
          onDismiss={() => {}}
        />
      )
      expect(document.querySelector('[data-toast-icon="warning"]')).toBeInTheDocument()
    })

    it('renders Info icon for info variant', () => {
      render(
        <Toast
          id="test-1"
          message="Info"
          variant="info"
          onDismiss={() => {}}
        />
      )
      expect(document.querySelector('[data-toast-icon="info"]')).toBeInTheDocument()
    })

    it('applies gap-3 (12px) between icon and content', () => {
      render(
        <Toast
          id="test-1"
          message="Message"
          variant="info"
          onDismiss={() => {}}
          data-testid="toast"
        />
      )
      expect(screen.getByTestId('toast')).toHaveClass('gap-3')
    })

    it('renders icon at 18px size (icon-md per design system)', () => {
      render(
        <Toast
          id="test-1"
          message="Message"
          variant="info"
          onDismiss={() => {}}
        />
      )
      const iconWrapper = document.querySelector('[data-toast-icon="info"]')
      expect(iconWrapper).toBeInTheDocument()
      const svg = iconWrapper?.querySelector('svg')
      expect(svg).toHaveAttribute('width', '18')
      expect(svg).toHaveAttribute('height', '18')
    })
  })

  describe('Design System Compliance', () => {
    it.each([
      ['applies rounded-lg border radius', 'rounded-lg'],
      ['applies p-4 padding (16px)', 'p-4'],
      // Shadow is applied via CSS .toast class, not Tailwind
      ['applies shadow via CSS (per design system)', 'toast'],
      ['applies flex layout', 'flex'],
      ['aligns items at start', 'items-start'],
      ['applies maximum width of 400px (per design system)', 'max-w-[400px]'],
    ])('%s', (_title, className) => {
      render(
        <Toast
          id="test-1"
          message="Message"
          variant="info"
          onDismiss={() => {}}
          data-testid="toast"
        />
      )
      expect(screen.getByTestId('toast')).toHaveClass(className)
    })
  })

  describe('Title and Description', () => {
    it('renders title when provided', () => {
      render(
        <Toast
          id="test-1"
          title="Toast Title"
          message="Message"
          variant="info"
          onDismiss={() => {}}
        />
      )
      expect(screen.getByText('Toast Title')).toBeInTheDocument()
    })

    it('applies font-semibold to title', () => {
      render(
        <Toast
          id="test-1"
          title="Toast Title"
          message="Message"
          variant="info"
          onDismiss={() => {}}
        />
      )
      expect(screen.getByText('Toast Title')).toHaveClass('font-semibold')
    })

    it('renders message as description', () => {
      render(
        <Toast
          id="test-1"
          message="Detailed message"
          variant="info"
          onDismiss={() => {}}
        />
      )
      expect(screen.getByText('Detailed message')).toBeInTheDocument()
    })

    it('applies text-sm to message', () => {
      render(
        <Toast
          id="test-1"
          title="Title"
          message="Message text"
          variant="info"
          onDismiss={() => {}}
        />
      )
      expect(screen.getByText('Message text')).toHaveClass('text-sm')
    })

    it('applies font-medium to message when no title (per design system)', () => {
      render(
        <Toast
          id="test-1"
          message="Primary message"
          variant="info"
          onDismiss={() => {}}
        />
      )
      expect(screen.getByText('Primary message')).toHaveClass('font-medium')
    })

    it('does not apply font-medium to description when title exists', () => {
      render(
        <Toast
          id="test-1"
          title="Title"
          message="Description text"
          variant="info"
          onDismiss={() => {}}
        />
      )
      expect(screen.getByText('Description text')).not.toHaveClass('font-medium')
    })

    it('wraps a long word of the title and of the message inside the card', () => {
      const title = 'orders_'.repeat(20)
      const message = 'payments/'.repeat(30)
      render(<Toast id="test-1" title={title} message={message} variant="error" onDismiss={() => {}} />)
      for (const text of [title, message]) {
        expect(screen.getByText(text).closest('[data-toast-content]')).toHaveClass('min-w-0', 'break-words')
      }
    })
  })

  describe('Dismiss Button', () => {
    it('renders dismiss button', () => {
      render(
        <Toast
          id="test-1"
          message="Message"
          variant="info"
          onDismiss={() => {}}
        />
      )
      expect(screen.getByRole('button', { name: /dismiss/i })).toBeInTheDocument()
    })

    it('calls onDismiss when dismiss button clicked', async () => {
      vi.useRealTimers()
      const user = userEvent.setup()
      const handleDismiss = vi.fn()

      render(
        <Toast
          id="test-1"
          message="Message"
          variant="info"
          onDismiss={handleDismiss}
        />
      )

      await user.click(screen.getByRole('button', { name: /dismiss/i }))
      expect(handleDismiss).toHaveBeenCalledWith('test-1')
    })

    it('has accessible label', () => {
      render(
        <Toast
          id="test-1"
          message="Message"
          variant="info"
          onDismiss={() => {}}
        />
      )
      expect(screen.getByRole('button')).toHaveAttribute('aria-label', 'Dismiss notification')
    })
  })

  describe('Auto-dismiss', () => {
    it('auto-dismisses after default duration (5000ms)', () => {
      const handleDismiss = vi.fn()

      render(
        <Toast
          id="test-1"
          message="Message"
          variant="info"
          onDismiss={handleDismiss}
        />
      )

      expect(handleDismiss).not.toHaveBeenCalled()

      act(() => {
        vi.advanceTimersByTime(5000)
      })

      expect(handleDismiss).toHaveBeenCalledWith('test-1')
    })

    it('auto-dismisses after custom duration', () => {
      const handleDismiss = vi.fn()

      render(
        <Toast
          id="test-1"
          message="Message"
          variant="info"
          onDismiss={handleDismiss}
          duration={3000}
        />
      )

      act(() => {
        vi.advanceTimersByTime(2999)
      })
      expect(handleDismiss).not.toHaveBeenCalled()

      act(() => {
        vi.advanceTimersByTime(1)
      })
      expect(handleDismiss).toHaveBeenCalledWith('test-1')
    })

    it.each(['error', 'warning'] as const)('%s: does not auto-dismiss', (variant) => {
      const handleDismiss = vi.fn()

      render(<Toast id="test-1" message="Message" variant={variant} onDismiss={handleDismiss} />)

      act(() => {
        vi.advanceTimersByTime(60_000)
      })

      expect(handleDismiss).not.toHaveBeenCalled()
    })
  })

  describe('Action Button', () => {
    it('renders action button when action is provided', () => {
      render(
        <Toast
          id="test-1"
          message="Message"
          variant="info"
          onDismiss={() => {}}
          action={{ label: 'Undo', onClick: () => {} }}
        />
      )
      expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument()
    })

    it('calls action onClick when action button clicked', async () => {
      vi.useRealTimers()
      const user = userEvent.setup()
      const handleAction = vi.fn()

      render(
        <Toast
          id="test-1"
          message="Message"
          variant="info"
          onDismiss={() => {}}
          action={{ label: 'Undo', onClick: handleAction }}
        />
      )

      await user.click(screen.getByRole('button', { name: 'Undo' }))
      expect(handleAction).toHaveBeenCalledTimes(1)
    })

    it('an action with an address is a link, also outside the router of the app (REQ-5.2.1.5)', () => {
      render(
        <Toast
          id="toast-1"
          title="Cannot delete suite"
          message="Execution exec-1 is still running. Stop it and try again."
          variant="error"
          onDismiss={() => {}}
          action={{ label: 'View execution', href: '/executions/exec-1' }}
        />
      )

      expect(screen.getByRole('link', { name: 'View execution' })).toHaveAttribute('href', '/executions/exec-1')
      expect(screen.queryByRole('button', { name: 'View execution' })).not.toBeInTheDocument()
    })

    it('a plain click on its link opens the page in the running app and closes the toast; Ctrl and Cmd leave it to the browser (REQ-5.2.1.5)', () => {
      const openInApp = vi.fn()
      const handleDismiss = vi.fn()
      setPageOpener(openInApp)
      render(
        <Toast
          id="toast-1"
          message="Execution exec-1 is still running."
          variant="error"
          onDismiss={handleDismiss}
          action={{ label: 'View execution', href: '/executions/exec-1' }}
        />
      )
      const link = screen.getByRole('link', { name: 'View execution' })
      let leftToBrowser = false
      const watch = (event: MouseEvent) => {
        leftToBrowser = !event.defaultPrevented
        // jsdom opens no tab, so the click ends here.
        event.preventDefault()
      }
      window.addEventListener('click', watch)

      for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
        fireEvent.click(link, modifier)
        expect(leftToBrowser).toBe(true)
      }
      expect(openInApp).not.toHaveBeenCalled()
      expect(handleDismiss).not.toHaveBeenCalled()

      fireEvent.click(link)
      window.removeEventListener('click', watch)
      expect(leftToBrowser).toBe(false)
      expect(openInApp).toHaveBeenCalledExactlyOnceWith('/executions/exec-1')
      expect(handleDismiss).toHaveBeenCalledExactlyOnceWith('toast-1')
    })

    it('dismisses toast after action click by default', async () => {
      vi.useRealTimers()
      const user = userEvent.setup()
      const handleDismiss = vi.fn()

      render(
        <Toast
          id="test-1"
          message="Message"
          variant="info"
          onDismiss={handleDismiss}
          action={{ label: 'Undo', onClick: () => {} }}
        />
      )

      await user.click(screen.getByRole('button', { name: 'Undo' }))
      expect(handleDismiss).toHaveBeenCalledWith('test-1')
    })

    it('does not dismiss after action click when dismissOnAction is false', async () => {
      vi.useRealTimers()
      const user = userEvent.setup()
      const handleDismiss = vi.fn()

      render(
        <Toast
          id="test-1"
          message="Message"
          variant="info"
          onDismiss={handleDismiss}
          action={{ label: 'Undo', onClick: () => {}, dismissOnAction: false }}
        />
      )

      await user.click(screen.getByRole('button', { name: 'Undo' }))
      expect(handleDismiss).not.toHaveBeenCalled()
    })
  })

  describe('Animation', () => {
    it.each([
      ['applies enter animation class', 'toast-enter'],
      ['applies duration-300 for toast transitions', 'duration-300'],
      ['applies ease-out timing function', 'ease-out'],
      ['respects reduced-motion preference', 'motion-reduce:transition-none'],
    ])('%s', (_title, className) => {
      render(
        <Toast
          id="test-1"
          message="Message"
          variant="info"
          onDismiss={() => {}}
          data-testid="toast"
        />
      )
      expect(screen.getByTestId('toast')).toHaveClass(className)
    })
  })
})

describe('ToastProvider', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(async () => {
    // Only run pending timers if fake timers are active
    // Wrap in act() to handle state updates from timer callbacks
    try {
      await act(async () => {
        vi.runOnlyPendingTimers()
      })
    } catch {
      // Timers not mocked (test used vi.useRealTimers())
    }
    vi.useRealTimers()
  })

  it('provides toast context to children', () => {
    render(
      <ToastProvider>
        <ToastTrigger />
        <ToastContainer />
      </ToastProvider>
    )
    expect(screen.getByTestId('trigger')).toBeInTheDocument()
  })

  it('throws error when useToast is used outside provider', () => {
    expect(() => {
      render(<ToastTrigger />)
    }).toThrow('useToast must be used within a ToastProvider')
  })
})

describe('ToastContainer', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(async () => {
    // Only run pending timers if fake timers are active
    // Wrap in act() to handle state updates from timer callbacks
    try {
      await act(async () => {
        vi.runOnlyPendingTimers()
      })
    } catch {
      // Timers not mocked (test used vi.useRealTimers())
    }
    vi.useRealTimers()
  })

  it('renders toast container', () => {
    render(
      <ToastProvider>
        <ToastContainer data-testid="container" />
      </ToastProvider>
    )
    expect(screen.getByTestId('container')).toBeInTheDocument()
  })

  it('is fixed to the window', () => {
    render(
      <ToastProvider>
        <ToastContainer data-testid="container" />
      </ToastProvider>
    )
    expect(screen.getByTestId('container')).toHaveClass('fixed')
  })

  it('applies z-index 9999 for proper stacking above dialogs', () => {
    render(
      <ToastProvider>
        <ToastContainer data-testid="container" />
      </ToastProvider>
    )
    expect(screen.getByTestId('container')).toHaveStyle({ zIndex: 9999 })
  })

  it('changes nothing after it mounts with no toast', async () => {
    vi.useRealTimers()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <ToastProvider>
        <ToastContainer data-testid="container" />
      </ToastProvider>
    )
    expect(screen.getByTestId('container')).toBeInTheDocument()

    // Outside act, React logs an error for every state update.
    await new Promise((done) => setTimeout(done, 400))
    const logged = [...consoleError.mock.calls]
    consoleError.mockRestore()

    expect(logged).toEqual([])
  })
})

describe('ToastContainer - the Backend offline pill (REQ-5.2.1.19)', () => {
  afterEach(() => {
    act(() => _resetConnectionMonitor())
  })

  function setStatus(status: 'online' | 'offline'): void {
    act(() => {
      useConnectionMonitor.setState({ status })
    })
  }

  /** Every class and style that can move the toasts. */
  function placeOf(container: HTMLElement): string {
    return [container, ...Array.from(container.querySelectorAll<HTMLElement>('*'))]
      .map((element) => `${element.className}|${element.getAttribute('style') ?? ''}`)
      .join('\n')
  }

  it.each([1, 2])('lifts the toasts above the pill while offline and puts them back once online, with %i open', (count) => {
    function Raise() {
      const { toast } = useToast()
      return (
        <button
          type="button"
          onClick={() => {
            for (let n = 1; n <= count; n += 1) toast({ variant: 'error', message: `Error ${n}` })
          }}
        >
          raise
        </button>
      )
    }
    render(
      <ToastProvider>
        <Raise />
        <ToastContainer data-testid="container" />
      </ToastProvider>
    )
    act(() => screen.getByRole('button', { name: 'raise' }).click())
    const container = screen.getByTestId('container')
    expect(container.querySelectorAll('[data-toast]')).toHaveLength(count)
    const online = placeOf(container)

    setStatus('offline')
    expect(placeOf(container)).not.toBe(online)

    setStatus('online')
    expect(placeOf(container)).toBe(online)
  })
})

describe('useToast Hook', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(async () => {
    // Only run pending timers if fake timers are active
    // Wrap in act() to handle state updates from timer callbacks
    try {
      await act(async () => {
        vi.runOnlyPendingTimers()
      })
    } catch {
      // Timers not mocked (test used vi.useRealTimers())
    }
    vi.useRealTimers()
  })

  it('toast function shows toast notification', async () => {
    vi.useRealTimers()
    const user = userEvent.setup()

    render(
      <ToastProvider>
        <ToastTrigger message="Hello World" />
        <ToastContainer />
      </ToastProvider>
    )

    await user.click(screen.getByTestId('trigger'))

    await waitFor(() => {
      expect(screen.getByText('Hello World')).toBeInTheDocument()
    })
  })

  it('success helper shows success toast', async () => {
    vi.useRealTimers()
    const user = userEvent.setup()

    function SuccessTrigger() {
      const { success } = useToast()
      return (
        <button onClick={() => success('Success!')} data-testid="trigger">
          Trigger
        </button>
      )
    }

    render(
      <ToastProvider>
        <SuccessTrigger />
        <ToastContainer />
      </ToastProvider>
    )

    await user.click(screen.getByTestId('trigger'))

    await waitFor(() => {
      expect(screen.getByText('Success!')).toBeInTheDocument()
      expect(document.querySelector('.toast-success')).toBeInTheDocument()
    })
  })

  it('error helper shows error toast', async () => {
    vi.useRealTimers()
    const user = userEvent.setup()

    function ErrorTrigger() {
      const { error } = useToast()
      return (
        <button onClick={() => error('Error!')} data-testid="trigger">
          Trigger
        </button>
      )
    }

    render(
      <ToastProvider>
        <ErrorTrigger />
        <ToastContainer />
      </ToastProvider>
    )

    await user.click(screen.getByTestId('trigger'))

    await waitFor(() => {
      expect(screen.getByText('Error!')).toBeInTheDocument()
      expect(document.querySelector('.toast-error')).toBeInTheDocument()
    })
  })

  it('warning helper shows warning toast', async () => {
    vi.useRealTimers()
    const user = userEvent.setup()

    function WarningTrigger() {
      const { warning } = useToast()
      return (
        <button onClick={() => warning('Warning!')} data-testid="trigger">
          Trigger
        </button>
      )
    }

    render(
      <ToastProvider>
        <WarningTrigger />
        <ToastContainer />
      </ToastProvider>
    )

    await user.click(screen.getByTestId('trigger'))

    await waitFor(() => {
      expect(screen.getByText('Warning!')).toBeInTheDocument()
      expect(document.querySelector('.toast-warning')).toBeInTheDocument()
    })
  })

  it('info helper shows info toast', async () => {
    vi.useRealTimers()
    const user = userEvent.setup()

    function InfoTrigger() {
      const { info } = useToast()
      return (
        <button onClick={() => info('Info!')} data-testid="trigger">
          Trigger
        </button>
      )
    }

    render(
      <ToastProvider>
        <InfoTrigger />
        <ToastContainer />
      </ToastProvider>
    )

    await user.click(screen.getByTestId('trigger'))

    await waitFor(() => {
      expect(screen.getByText('Info!')).toBeInTheDocument()
      expect(document.querySelector('.toast-info')).toBeInTheDocument()
    })
  })

  it('dismiss function removes specific toast', async () => {
    vi.useRealTimers()
    const user = userEvent.setup()

    function DismissTrigger() {
      const { toast, dismiss } = useToast()
      return (
        <>
          <button
            onClick={() => toast({ id: 'toast-1', message: 'Toast 1', variant: 'info' })}
            data-testid="show"
          >
            Show
          </button>
          <button onClick={() => dismiss('toast-1')} data-testid="dismiss">
            Dismiss
          </button>
        </>
      )
    }

    render(
      <ToastProvider>
        <DismissTrigger />
        <ToastContainer />
      </ToastProvider>
    )

    await user.click(screen.getByTestId('show'))
    await waitFor(() => {
      expect(screen.getByText('Toast 1')).toBeInTheDocument()
    })

    await user.click(screen.getByTestId('dismiss'))
    await waitFor(() => {
      expect(screen.queryByText('Toast 1')).not.toBeInTheDocument()
    })
  })
})

describe('Multiple Toasts', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(async () => {
    // Only run pending timers if fake timers are active
    // Wrap in act() to handle state updates from timer callbacks
    try {
      await act(async () => {
        vi.runOnlyPendingTimers()
      })
    } catch {
      // Timers not mocked (test used vi.useRealTimers())
    }
    vi.useRealTimers()
  })

  it('renders multiple toasts in stack', async () => {
    vi.useRealTimers()
    const user = userEvent.setup()

    function MultiToastTrigger() {
      const { toast } = useToast()
      return (
        <button
          onClick={() => {
            toast({ id: '1', message: 'First', variant: 'info' })
            toast({ id: '2', message: 'Second', variant: 'success' })
            toast({ id: '3', message: 'Third', variant: 'warning' })
          }}
          data-testid="trigger"
        >
          Show Toasts
        </button>
      )
    }

    render(
      <ToastProvider>
        <MultiToastTrigger />
        <ToastContainer />
      </ToastProvider>
    )

    await user.click(screen.getByTestId('trigger'))

    await waitFor(() => {
      expect(screen.getByText('First')).toBeInTheDocument()
      expect(screen.getByText('Second')).toBeInTheDocument()
      expect(screen.getByText('Third')).toBeInTheDocument()
    })
  })
})

describe('Accessibility', () => {
  it('has aria-live="polite" for info toasts', () => {
    render(
      <Toast
        id="test-1"
        message="Info"
        variant="info"
        onDismiss={() => {}}
      />
    )
    expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite')
  })

  it('has aria-live="assertive" for error toasts', () => {
    render(
      <Toast
        id="test-1"
        message="Error"
        variant="error"
        onDismiss={() => {}}
      />
    )
    expect(screen.getByRole('alert')).toHaveAttribute('aria-live', 'assertive')
  })

  it('dismiss button is focusable', () => {
    render(
      <Toast
        id="test-1"
        message="Message"
        variant="info"
        onDismiss={() => {}}
      />
    )
    const dismissButton = screen.getByRole('button', { name: /dismiss/i })
    expect(dismissButton).not.toHaveAttribute('tabindex', '-1')
  })

  it('action button is focusable', () => {
    render(
      <Toast
        id="test-1"
        message="Message"
        variant="info"
        onDismiss={() => {}}
        action={{ label: 'Undo', onClick: () => {} }}
      />
    )
    const actionButton = screen.getByRole('button', { name: 'Undo' })
    expect(actionButton).not.toHaveAttribute('tabindex', '-1')
  })
})

/**
 * REQ-5.2.1.19: Additional tests for complete coverage
 */
describe('REQ-5.2.1.19 Complete Coverage', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(async () => {
    // Wrap in act() to handle state updates from timer callbacks
    try {
      await act(async () => {
        vi.runOnlyPendingTimers()
      })
    } catch {
      // Timers not mocked
    }
    vi.useRealTimers()
  })

  describe('Container Class', () => {
    it('applies toast-container class to container', () => {
      render(
        <ToastProvider>
          <ToastContainer data-testid="container" />
        </ToastProvider>
      )
      expect(screen.getByTestId('container')).toHaveClass('toast-container')
    })
  })

  describe('Helper Methods with Title', () => {
    it('success helper shows toast with title', async () => {
      vi.useRealTimers()
      const user = userEvent.setup()

      function SuccessWithTitleTrigger() {
        const { success } = useToast()
        return (
          <button onClick={() => success('Operation completed', 'Success!')} data-testid="trigger">
            Trigger
          </button>
        )
      }

      render(
        <ToastProvider>
          <SuccessWithTitleTrigger />
          <ToastContainer />
        </ToastProvider>
      )

      await user.click(screen.getByTestId('trigger'))

      await waitFor(() => {
        expect(screen.getByText('Success!')).toBeInTheDocument()
        expect(screen.getByText('Operation completed')).toBeInTheDocument()
      })
    })

    it('error helper shows toast with title', async () => {
      vi.useRealTimers()
      const user = userEvent.setup()

      function ErrorWithTitleTrigger() {
        const { error } = useToast()
        return (
          <button onClick={() => error('Something went wrong', 'Error!')} data-testid="trigger">
            Trigger
          </button>
        )
      }

      render(
        <ToastProvider>
          <ErrorWithTitleTrigger />
          <ToastContainer />
        </ToastProvider>
      )

      await user.click(screen.getByTestId('trigger'))

      await waitFor(() => {
        expect(screen.getByText('Error!')).toBeInTheDocument()
        expect(screen.getByText('Something went wrong')).toBeInTheDocument()
      })
    })

    it('warning helper shows toast with title', async () => {
      vi.useRealTimers()
      const user = userEvent.setup()

      function WarningWithTitleTrigger() {
        const { warning } = useToast()
        return (
          <button onClick={() => warning('Please review', 'Warning!')} data-testid="trigger">
            Trigger
          </button>
        )
      }

      render(
        <ToastProvider>
          <WarningWithTitleTrigger />
          <ToastContainer />
        </ToastProvider>
      )

      await user.click(screen.getByTestId('trigger'))

      await waitFor(() => {
        expect(screen.getByText('Warning!')).toBeInTheDocument()
        expect(screen.getByText('Please review')).toBeInTheDocument()
      })
    })

    it('info helper shows toast with title', async () => {
      vi.useRealTimers()
      const user = userEvent.setup()

      function InfoWithTitleTrigger() {
        const { info } = useToast()
        return (
          <button onClick={() => info('Good to know', 'Info!')} data-testid="trigger">
            Trigger
          </button>
        )
      }

      render(
        <ToastProvider>
          <InfoWithTitleTrigger />
          <ToastContainer />
        </ToastProvider>
      )

      await user.click(screen.getByTestId('trigger'))

      await waitFor(() => {
        expect(screen.getByText('Info!')).toBeInTheDocument()
        expect(screen.getByText('Good to know')).toBeInTheDocument()
      })
    })
  })

  describe('Custom ID Support', () => {
    it('uses provided custom ID for toast', async () => {
      vi.useRealTimers()
      const user = userEvent.setup()

      function CustomIdTrigger() {
        const { toast, dismiss } = useToast()
        return (
          <>
            <button
              onClick={() => toast({ id: 'my-custom-id', message: 'Custom toast', variant: 'info' })}
              data-testid="show"
            >
              Show
            </button>
            <button onClick={() => dismiss('my-custom-id')} data-testid="dismiss">
              Dismiss
            </button>
          </>
        )
      }

      render(
        <ToastProvider>
          <CustomIdTrigger />
          <ToastContainer />
        </ToastProvider>
      )

      await user.click(screen.getByTestId('show'))
      await waitFor(() => {
        expect(screen.getByText('Custom toast')).toBeInTheDocument()
      })

      // Dismiss using custom ID should work
      await user.click(screen.getByTestId('dismiss'))
      await waitFor(() => {
        expect(screen.queryByText('Custom toast')).not.toBeInTheDocument()
      })
    })

    it('generates unique ID when not provided', async () => {
      vi.useRealTimers()
      const user = userEvent.setup()

      function AutoIdTrigger() {
        const { toast } = useToast()
        return (
          <button
            onClick={() => {
              toast({ message: 'First', variant: 'info' })
              toast({ message: 'Second', variant: 'info' })
            }}
            data-testid="trigger"
          >
            Show
          </button>
        )
      }

      render(
        <ToastProvider>
          <AutoIdTrigger />
          <ToastContainer />
        </ToastProvider>
      )

      await user.click(screen.getByTestId('trigger'))

      await waitFor(() => {
        expect(screen.getByText('First')).toBeInTheDocument()
        expect(screen.getByText('Second')).toBeInTheDocument()
      })
    })
  })

  describe('Variant ARIA Properties', () => {
    it('success toast has aria-live="polite"', () => {
      render(
        <Toast
          id="test-1"
          message="Success"
          variant="success"
          onDismiss={() => {}}
        />
      )
      expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite')
    })

    it('warning toast has aria-live="polite"', () => {
      render(
        <Toast
          id="test-1"
          message="Warning"
          variant="warning"
          onDismiss={() => {}}
        />
      )
      expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite')
    })
  })

  describe('Description Styling', () => {
    it('applies text-muted to description when title exists', () => {
      render(
        <Toast
          id="test-1"
          title="Title"
          message="Description text"
          variant="info"
          onDismiss={() => {}}
        />
      )
      expect(screen.getByText('Description text')).toHaveClass('text-muted')
    })
  })

  describe('Border Styling', () => {
    it('applies border class to toast', () => {
      render(
        <Toast
          id="test-1"
          message="Message"
          variant="info"
          onDismiss={() => {}}
          data-testid="toast"
        />
      )
      expect(screen.getByTestId('toast')).toHaveClass('border')
    })
  })

  describe('Duration Configuration', () => {
    it('supports custom duration through toast function', async () => {
      vi.useRealTimers()
      const user = userEvent.setup()

      function CustomDurationTrigger() {
        const { toast } = useToast()
        return (
          <button
            onClick={() => toast({ message: 'Quick toast', variant: 'info', duration: 1000 })}
            data-testid="trigger"
          >
            Show
          </button>
        )
      }

      render(
        <ToastProvider>
          <CustomDurationTrigger />
          <ToastContainer />
        </ToastProvider>
      )

      await user.click(screen.getByTestId('trigger'))

      await waitFor(() => {
        expect(screen.getByText('Quick toast')).toBeInTheDocument()
      })
    })
  })

  describe('Action Button Styling', () => {
    it.each([
      ['action button has primary text color', 'text-primary'],
      ['action button has hover underline style', 'hover:underline'],
      ['action button has margin top', 'mt-2'],
    ])('%s', (_title, className) => {
      render(
        <Toast
          id="test-1"
          message="Message"
          variant="info"
          onDismiss={() => {}}
          action={{ label: 'Undo', onClick: () => {} }}
        />
      )
      const actionButton = screen.getByRole('button', { name: 'Undo' })
      expect(actionButton).toHaveClass(className)
    })
  })

  describe('Dismiss Button Styling', () => {
    it('dismiss button has muted text color', () => {
      render(
        <Toast
          id="test-1"
          message="Message"
          variant="info"
          onDismiss={() => {}}
        />
      )
      const dismissButton = screen.getByRole('button', { name: /dismiss/i })
      expect(dismissButton).toHaveClass('text-muted')
    })

    it('dismiss button has hover styles', () => {
      render(
        <Toast
          id="test-1"
          message="Message"
          variant="info"
          onDismiss={() => {}}
        />
      )
      const dismissButton = screen.getByRole('button', { name: /dismiss/i })
      expect(dismissButton).toHaveClass('hover:bg-subtle')
      expect(dismissButton).toHaveClass('hover:text-default')
    })

    it('dismiss button has rounded style', () => {
      render(
        <Toast
          id="test-1"
          message="Message"
          variant="info"
          onDismiss={() => {}}
        />
      )
      const dismissButton = screen.getByRole('button', { name: /dismiss/i })
      expect(dismissButton).toHaveClass('rounded')
    })

    it('dismiss button has minimum 20px touch target (per design system)', () => {
      render(
        <Toast
          id="test-1"
          message="Message"
          variant="info"
          onDismiss={() => {}}
        />
      )
      const dismissButton = screen.getByRole('button', { name: /dismiss/i })
      // Design system specifies 20px touch target
      // Button uses p-1 (4px padding) around 16px icon = 24px total
      // Also uses -m-1 to pull in the visual hit area
      // min-w-5 min-h-5 ensures minimum 20px touch target
      expect(dismissButton).toHaveClass('min-w-5')
      expect(dismissButton).toHaveClass('min-h-5')
    })
  })

  describe('Stack after a dismissal', () => {
    it('keeps the remaining toasts in order when the middle toast is dismissed', async () => {
      vi.useRealTimers()
      const user = userEvent.setup()

      function StackRepositionTrigger() {
        const { toast, dismiss } = useToast()
        return (
          <>
            <button
              onClick={() => {
                toast({ id: 'toast-1', message: 'First', variant: 'info' })
                toast({ id: 'toast-2', message: 'Second', variant: 'success' })
                toast({ id: 'toast-3', message: 'Third', variant: 'warning' })
              }}
              data-testid="show"
            >
              Show
            </button>
            <button onClick={() => dismiss('toast-2')} data-testid="dismiss-middle">
              Dismiss Middle
            </button>
          </>
        )
      }

      render(
        <ToastProvider>
          <StackRepositionTrigger />
          <ToastContainer data-testid="container" />
        </ToastProvider>
      )

      await user.click(screen.getByTestId('show'))

      await waitFor(() => {
        expect(screen.getByText('First')).toBeInTheDocument()
        expect(screen.getByText('Second')).toBeInTheDocument()
        expect(screen.getByText('Third')).toBeInTheDocument()
      })

      // Dismiss the middle toast
      await user.click(screen.getByTestId('dismiss-middle'))

      // Verify middle toast is removed and others remain
      await waitFor(() => {
        expect(screen.queryByText('Second')).not.toBeInTheDocument()
        expect(screen.getByText('First')).toBeInTheDocument()
        expect(screen.getByText('Third')).toBeInTheDocument()
      })

      // Verify remaining toasts maintain correct order
      const container = screen.getByTestId('container')
      const remainingToasts = container.querySelectorAll('[data-toast]')
      expect(remainingToasts).toHaveLength(2)
      expect(remainingToasts[0]).toHaveTextContent('First')
      expect(remainingToasts[1]).toHaveTextContent('Third')
    })
  })
})

describe('More errors at once than the pile holds', () => {
  function SixErrors() {
    const { error } = useToast()
    return (
      <button type="button" onClick={() => ['m0', 'm1', 'm2', 'm3', 'm4', 'm5'].forEach((message) => error(message))}>
        Fail
      </button>
    )
  }

  it('never draws the ones pushed out before their first render, and shows the last one', async () => {
    render(
      <ToastProvider>
        <SixErrors />
        <ToastContainer />
      </ToastProvider>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Fail' }))
    expect(screen.getByText('m5')).toBeInTheDocument()
    expect(screen.getByText('m1')).toBeInTheDocument()
    expect(screen.queryByText('m0')).not.toBeInTheDocument()
  })
})
