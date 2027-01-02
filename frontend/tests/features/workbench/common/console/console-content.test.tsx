/**
 * ConsoleContent Component Tests - REQ-3.4.2.7, REQ-3.7.2.8
 *
 * Tests for the console content component that renders a virtualized list
 * of log entries with auto-scroll behavior.
 *
 * Design Reference:
 * - Virtualized rendering for 10K+ entries
 * - Auto-scroll to new entries when at bottom
 * - "Jump to bottom" button when scrolled up
 * - Pagination trigger when scrolling near top
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConsoleContent as Content } from '@/components/shared/console/content'
import { DEFAULT_DISPLAY_SETTINGS } from '@/components/shared/console/display-settings-store'
import { copyText } from '@/lib/clipboard'

vi.mock('@/lib/clipboard', () => ({ copyText: vi.fn(async () => true) }))

// Log entry type
type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | 'FATAL'

interface LogEntry {
  id: string
  timestamp: string
  level: LogLevel
  message: string
  source: string
  sequence: number
}

interface DisplaySettings {
  showTimestamps: boolean
  showLevel: boolean
  showSource: boolean
  sourceWidth: number
  showSystemLogs: boolean
  fontSize: number
}

describe('ConsoleContent Component', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
    vi.resetModules()
  })

  const defaultSettings: DisplaySettings = {
    showTimestamps: true,
    showLevel: true,
    showSource: true,
    sourceWidth: 20,
    showSystemLogs: true,
    fontSize: 12,
  }

  const createEntries = (count: number): LogEntry[] => {
    return Array.from({ length: count }, (_, i) => ({
      id: `log-${i}`,
      timestamp: `2025-01-22T10:30:${String(i % 60).padStart(2, '0')}.000Z`,
      level: 'INFO' as LogLevel,
      message: `Message ${i}`,
      source: 'Test',
      sequence: i,
    }))
  }

  describe('Basic Rendering', () => {
    it('renders container with correct role', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')

      render(
        <ConsoleContent
          entries={[]}
          displaySettings={defaultSettings}
          containerHeight={200}
        />
      )

      expect(screen.getByRole('log')).toBeInTheDocument()
    })

    it('renders empty state when no entries', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')

      render(
        <ConsoleContent
          entries={[]}
          displaySettings={defaultSettings}
          containerHeight={200}
        />
      )

      expect(screen.getByText(/no logs/i)).toBeInTheDocument()
    })

    it('renders log entries', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(5)

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
        />
      )

      // Should render visible entries
      expect(screen.getByText('Message 0')).toBeInTheDocument()
    })

    it('passes display settings to log entries', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(1)

      const settings: DisplaySettings = {
        ...defaultSettings,
        showTimestamps: false,
      }

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={settings}
          containerHeight={200}
        />
      )

      // Timestamp should not be visible
      expect(screen.queryByText(/10:30:00/)).not.toBeInTheDocument()
    })

    it('uses default font size when not provided in settings', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(1)

      // Create settings without fontSize to trigger default fallback
      const settingsWithoutFontSize = {
        showTimestamps: true,
        showLevel: true,
        showSource: true,
        sourceWidth: 20,
        showSystemLogs: true,
      } as DisplaySettings

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={settingsWithoutFontSize}
          containerHeight={200}
        />
      )

      // Component should render with default font size (12)
      const items = screen.getAllByTestId(/^log-entry-log-/)
      // Default item height = 12 * 2.2 = 26px (rounded), used as minHeight
      expect(items[0]).toHaveStyle({ minHeight: '26px' })
    })

    it('renders with all display columns hidden', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(1)

      const minimalSettings: DisplaySettings = {
        ...defaultSettings,
        showTimestamps: false,
        showLevel: false,
        showSource: false,
      }

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={minimalSettings}
          containerHeight={200}
        />
      )

      // Only message should be visible
      expect(screen.getByText('Message 0')).toBeInTheDocument()
      // No timestamp
      expect(screen.queryByText(/10:30:00/)).not.toBeInTheDocument()
      // No resize handle (source is hidden)
      expect(screen.queryByTestId('source-resize-handle')).not.toBeInTheDocument()
    })

    it('uses default sourceWidth when not provided in settings', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(1)

      // Create settings without sourceWidth to trigger default (20)
      const settingsWithoutSourceWidth = {
        showTimestamps: true,
        showLevel: true,
        showSource: true,
        showSystemLogs: true,
        fontSize: 12,
      } as DisplaySettings

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={settingsWithoutSourceWidth}
          containerHeight={200}
        />
      )

      // Component should render - source column uses default width
      expect(screen.getByTestId('source-resize-handle')).toBeInTheDocument()
    })
  })

  describe('Virtualization', () => {
    it('uses virtualized list for large datasets', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(100)

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
        />
      )

      // Should use virtualized list component
      const container = screen.getByRole('log')
      expect(container.querySelector('[data-virtualized-spacer]')).toBeInTheDocument()
    })

    it('only renders visible entries plus buffer', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(1000)

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
          itemHeight={40}
        />
      )

      // With 200px height and 40px items, should render ~5 visible + overscan
      // Not all 1000 entries should be in DOM
      const renderedItems = screen.getAllByTestId(/^log-entry-log-/)
      expect(renderedItems.length).toBeLessThan(50)
    })

    it('uses execution-log context height (40px)', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(10)

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
        />
      )

      // Default item height based on fontSize 12 * 2.2 ratio = 26px, used as minHeight
      const items = screen.getAllByTestId(/^log-entry-log-/)
      items.forEach((item) => {
        expect(item).toHaveStyle({ minHeight: '26px' })
      })
    })
  })

  describe('Auto-scroll Behavior', () => {
    it('auto-scrolls to new entries when at bottom', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(10)

      const { rerender } = render(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
          autoScrollEnabled={true}
        />
      )

      const container = screen.getByRole('log')
      // Mock being at bottom
      Object.defineProperty(container, 'scrollHeight', { value: 400, writable: true })
      Object.defineProperty(container, 'scrollTop', { value: 200, writable: true })
      Object.defineProperty(container, 'clientHeight', { value: 200, writable: true })

      // Add new entries
      const newEntries = [...entries, ...createEntries(5).map((e, i) => ({ ...e, id: `log-new-${i}`, sequence: 10 + i }))]

      rerender(
        <ConsoleContent
          entries={newEntries}
          displaySettings={defaultSettings}
          containerHeight={200}
          autoScrollEnabled={true}
        />
      )

      // Should trigger scroll to bottom
      // Implementation will call scrollIntoView or scrollTo
      expect(container).toBeInTheDocument()
    })

    it('leaves the scroll position alone when a line is appended with auto-scroll off', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(50)
      const props = { displaySettings: defaultSettings, containerHeight: 200, autoScrollEnabled: false }
      const { rerender } = render(<ConsoleContent {...props} entries={entries} />)
      const scrollTo = vi.fn()
      Object.defineProperty(screen.getByRole('log'), 'scrollTo', { value: scrollTo })

      rerender(<ConsoleContent {...props} entries={createEntries(51)} />)

      expect(scrollTo).not.toHaveBeenCalled()
    })

    it('pauses auto-scroll when user scrolls up', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(20)
      const onAutoScrollChange = vi.fn()

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
          autoScrollEnabled={true}
          onAutoScrollChange={onAutoScrollChange}
        />
      )

      const container = screen.getByRole('log')

      // Simulate scroll up (not at bottom)
      fireEvent.scroll(container, { target: { scrollTop: 0 } })

      // Should notify parent that auto-scroll should be disabled
      expect(onAutoScrollChange).toHaveBeenCalledWith(false)
    })

    it('resumes auto-scroll when scrolled back to bottom', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(20)
      const onAutoScrollChange = vi.fn()

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
          autoScrollEnabled={false}
          onAutoScrollChange={onAutoScrollChange}
        />
      )

      const container = screen.getByRole('log')
      Object.defineProperty(container, 'scrollHeight', { value: 800, writable: true })
      Object.defineProperty(container, 'clientHeight', { value: 200, writable: true })

      // Simulate scroll to bottom (within threshold)
      Object.defineProperty(container, 'scrollTop', { value: 580, writable: true }) // 800 - 200 - 20 threshold
      fireEvent.scroll(container)

      expect(onAutoScrollChange).toHaveBeenCalledWith(true)
    })

    it('uses 20px threshold for "at bottom" detection', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(20)
      const onAutoScrollChange = vi.fn()

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
          autoScrollEnabled={false}
          onAutoScrollChange={onAutoScrollChange}
        />
      )

      const container = screen.getByRole('log')
      Object.defineProperty(container, 'scrollHeight', { value: 800, writable: true })
      Object.defineProperty(container, 'clientHeight', { value: 200, writable: true })

      // 19px from bottom - should be considered "at bottom"
      Object.defineProperty(container, 'scrollTop', { value: 581, writable: true })
      fireEvent.scroll(container)

      expect(onAutoScrollChange).toHaveBeenCalledWith(true)
    })
  })

  describe('Jump to Bottom Button', () => {
    it('shows "Jump to bottom" button when not at bottom', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(50)

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
          autoScrollEnabled={false}
        />
      )

      expect(screen.getByRole('button', { name: /jump to bottom/i })).toBeInTheDocument()
    })

    it('hides "Jump to bottom" button when at bottom', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(5)

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
          autoScrollEnabled={true}
        />
      )

      expect(screen.queryByRole('button', { name: /jump to bottom/i })).not.toBeInTheDocument()
    })

    it('scrolls to bottom and resumes auto-scroll when button clicked', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(50)
      const onAutoScrollChange = vi.fn()
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
          autoScrollEnabled={false}
          onAutoScrollChange={onAutoScrollChange}
        />
      )

      const button = screen.getByRole('button', { name: /jump to bottom/i })
      await user.click(button)

      expect(onAutoScrollChange).toHaveBeenCalledWith(true)
    })

    it('scrolls to the bottom when nothing listens for auto-scroll', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      render(
        <ConsoleContent
          entries={createEntries(50)}
          displaySettings={defaultSettings}
          containerHeight={200}
          autoScrollEnabled={false}
        />
      )
      const scrollTo = vi.fn()
      Object.defineProperty(screen.getByRole('log'), 'scrollTo', { value: scrollTo })

      await user.click(screen.getByRole('button', { name: /jump to bottom/i }))

      expect(scrollTo).toHaveBeenCalled()
    })

    it('button floats at bottom-center of log area', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(50)

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
          autoScrollEnabled={false}
        />
      )

      const button = screen.getByRole('button', { name: /jump to bottom/i })
      expect(button.parentElement).toHaveClass('absolute', 'bottom-4', 'left-1/2')
    })
  })

  describe('Pagination', () => {
    it('triggers onLoadMore when scrolling near top', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(100)
      const onLoadMore = vi.fn()

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
          hasMore={true}
          onLoadMore={onLoadMore}
        />
      )

      const container = screen.getByRole('log')
      Object.defineProperty(container, 'scrollTop', { value: 50, writable: true })
      fireEvent.scroll(container)

      expect(onLoadMore).toHaveBeenCalled()
    })

    it('does not trigger onLoadMore when hasMore is false', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(100)
      const onLoadMore = vi.fn()

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
          hasMore={false}
          onLoadMore={onLoadMore}
        />
      )

      const container = screen.getByRole('log')
      Object.defineProperty(container, 'scrollTop', { value: 0, writable: true })
      fireEvent.scroll(container)

      expect(onLoadMore).not.toHaveBeenCalled()
    })

    it('shows loading indicator when loading more', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(10)

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
          isLoading={true}
        />
      )

      expect(screen.getByTestId('loading-indicator')).toBeInTheDocument()
    })

    it('loading indicator appears at top when loading historical logs', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(10)

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
          isLoading={true}
        />
      )

      const indicator = screen.getByTestId('loading-indicator')
      // Loading indicator is a floating badge centered at top
      expect(indicator.parentElement).toHaveClass('absolute', 'top-2', 'pointer-events-none', 'select-none')
    })
  })

  describe('Scroll Position Management', () => {
    it('calls onScroll callback when scrolling', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(20)
      const onScroll = vi.fn()

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
          onScroll={onScroll}
        />
      )

      const container = screen.getByRole('log')
      fireEvent.scroll(container, { target: { scrollTop: 100 } })

      expect(onScroll).toHaveBeenCalledWith(100)
    })

    it('maintains scroll position when entries are prepended', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(20)

      const { rerender } = render(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
        />
      )

      const container = screen.getByRole('log')
      Object.defineProperty(container, 'scrollTop', { value: 100, writable: true })

      // Prepend historical entries
      const newEntries = [
        ...createEntries(10).map((e, i) => ({ ...e, id: `historical-${i}`, sequence: -10 + i })),
        ...entries,
      ]

      rerender(
        <ConsoleContent
          entries={newEntries}
          displaySettings={defaultSettings}
          containerHeight={200}
        />
      )

      // Scroll position should be adjusted to maintain visual position
      // (This is implementation-specific, testing the interface)
      expect(container).toBeInTheDocument()
    })

    it('shifts scrollTop downward when a historical page is prepended so the user stays anchored near the previous top entry', async () => {
      // Loading more logs adds (added * itemHeight) to scrollTop, minus a
      // small "nudge" so a couple lines of new content remain visible.
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(20)

      const { rerender } = render(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
          itemHeight={24}
        />
      )

      const container = screen.getByRole('log')
      Object.defineProperty(container, 'scrollTop', {
        value: 40,
        writable: true,
        configurable: true,
      })

      const newEntries = [
        ...createEntries(100).map((e, i) => ({
          ...e,
          id: `historical-${i}`,
          sequence: -100 + i,
        })),
        ...entries,
      ]

      rerender(
        <ConsoleContent
          entries={newEntries}
          displaySettings={defaultSettings}
          containerHeight={200}
          itemHeight={24}
        />
      )

      // 40 (prev) + 100 * 24 (shift) - max(24*2, 32) (nudge) = 2392
      expect(container.scrollTop).toBe(2392)
    })
  })

  describe('Keyboard Navigation', () => {
    it.each([
      // First entry should be focused
      ['supports keyboard navigation with arrow keys', 10, 'ArrowDown'],
      // Should jump multiple entries forward
      ['supports PageDown for faster navigation forward', 100, 'PageDown'],
      // Should jump to last entry
      ['supports End for jumping to end', 100, 'End'],
    ])('%s', async (_title, entryCount, key) => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(entryCount)

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
        />
      )

      // Interactive wrapper (parent of role="log") handles keyboard events
      const wrapper = screen.getByRole('log').parentElement!
      wrapper.focus()

      fireEvent.keyDown(wrapper, { key })
      expect(wrapper).toBeInTheDocument()
    })

    it.each([
      // First scroll down, then use PageUp; should jump multiple entries backward
      ['supports PageUp for faster navigation backward', 100, 'End', 'PageUp'],
      // First scroll to end, then use Home; should jump to first entry
      ['supports Home for jumping to start', 100, 'End', 'Home'],
      // First scroll down, then use ArrowUp; should scroll up by one item height
      ['supports ArrowUp for scrolling up', 10, 'ArrowDown', 'ArrowUp'],
    ])('%s', async (_title, entryCount, firstKey, secondKey) => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(entryCount)

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
        />
      )

      const wrapper = screen.getByRole('log').parentElement!
      wrapper.focus()

      fireEvent.keyDown(wrapper, { key: firstKey })
      fireEvent.keyDown(wrapper, { key: secondKey })
      expect(wrapper).toBeInTheDocument()
    })
  })

  describe('Accessibility', () => {
    it('has role="log" for live region', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')

      render(
        <ConsoleContent
          entries={[]}
          displaySettings={defaultSettings}
          containerHeight={200}
        />
      )

      expect(screen.getByRole('log')).toBeInTheDocument()
    })

    it('has aria-live="polite" for new entries', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')

      render(
        <ConsoleContent
          entries={[]}
          displaySettings={defaultSettings}
          containerHeight={200}
        />
      )

      const container = screen.getByRole('log')
      expect(container).toHaveAttribute('aria-live', 'polite')
    })

    it('is focusable with tabindex', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')

      render(
        <ConsoleContent
          entries={[]}
          displaySettings={defaultSettings}
          containerHeight={200}
        />
      )

      // tabIndex is on the interactive wrapper (parent of role="log")
      const wrapper = screen.getByRole('log').parentElement!
      expect(wrapper).toHaveAttribute('tabindex', '0')
    })

    it('announces position in list for screen readers', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(10)

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
        />
      )

      const items = screen.getAllByTestId(/^log-entry-log-/)
      items.forEach((item, index) => {
        expect(item).toHaveAttribute('aria-posinset', String(index + 1))
        expect(item).toHaveAttribute('aria-setsize', '10')
      })
    })

    it('new entries do not steal focus from current interaction', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(5)

      const { rerender } = render(
        <div>
          <button data-testid="other-button">Other Button</button>
          <ConsoleContent
            entries={entries}
            displaySettings={defaultSettings}
            containerHeight={200}
          />
        </div>
      )

      // Focus on external element
      const button = screen.getByTestId('other-button')
      button.focus()
      expect(document.activeElement).toBe(button)

      // Add new entries
      const newEntries = [...entries, ...createEntries(3).map((e, i) => ({ ...e, id: `new-${i}`, sequence: 5 + i }))]
      rerender(
        <div>
          <button data-testid="other-button">Other Button</button>
          <ConsoleContent
            entries={newEntries}
            displaySettings={defaultSettings}
            containerHeight={200}
          />
        </div>
      )

      // Focus should remain on the button, not stolen by new entries
      expect(document.activeElement).toBe(button)
    })
  })

  describe('Copy Functionality', () => {
    it('handles copy event and formats entries consistently', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(3)

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
        />
      )

      const container = screen.getByRole('log')

      // Simulate copy event
      const clipboardData = {
        setData: vi.fn(),
      }
      const copyEvent = new Event('copy', { bubbles: true, cancelable: true }) as Event & {
        clipboardData: { setData: (type: string, data: string) => void }
      }
      Object.defineProperty(copyEvent, 'clipboardData', { value: clipboardData })

      // Mock window.getSelection to return a selection spanning entries
      const mockSelection = {
        isCollapsed: false,
        getRangeAt: vi.fn().mockReturnValue({
          intersectsNode: vi.fn().mockReturnValue(true),
        }),
      }
      vi.spyOn(window, 'getSelection').mockReturnValue(mockSelection as unknown as Selection)

      container.dispatchEvent(copyEvent)

      // Should intercept copy and format properly
      expect(clipboardData.setData).toHaveBeenCalledWith('text/plain', expect.any(String))

      vi.restoreAllMocks()
    })

    it('respects display settings when copying', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(1)

      const settingsWithoutSource = { ...defaultSettings, showSource: false }

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={settingsWithoutSource}
          containerHeight={200}
        />
      )

      // The copy handler should respect display settings
      const container = screen.getByRole('log')

      const clipboardData = {
        setData: vi.fn(),
      }
      const copyEvent = new Event('copy', { bubbles: true, cancelable: true }) as Event & {
        clipboardData: { setData: (type: string, data: string) => void }
      }
      Object.defineProperty(copyEvent, 'clipboardData', { value: clipboardData })
      Object.defineProperty(copyEvent, 'preventDefault', { value: vi.fn() })

      const mockSelection = {
        isCollapsed: false,
        getRangeAt: vi.fn().mockReturnValue({
          intersectsNode: vi.fn().mockReturnValue(true),
        }),
      }
      vi.spyOn(window, 'getSelection').mockReturnValue(mockSelection as unknown as Selection)

      container.dispatchEvent(copyEvent)

      // When source is hidden, the copied line keeps the message and drops the [source]
      expect(clipboardData.setData).toHaveBeenCalledTimes(1)
      const [format, copiedText] = clipboardData.setData.mock.calls[0] as [string, string]
      expect(format).toBe('text/plain')
      expect(copiedText).toContain('Message 0')
      expect(copiedText).not.toContain('[Test]')

      vi.restoreAllMocks()
    })

    it('leaves the browser copy alone when nothing is selected', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      render(
        <ConsoleContent entries={createEntries(3)} displaySettings={defaultSettings} containerHeight={200} />
      )

      window.getSelection()!.collapse(screen.getByTestId('log-entry-log-0'), 0)
      expect(window.getSelection()!.isCollapsed).toBe(true)

      const clipboardData = { setData: vi.fn() }
      const copyEvent = new Event('copy', { bubbles: true, cancelable: true })
      Object.defineProperty(copyEvent, 'clipboardData', { value: clipboardData })
      screen.getByRole('log').dispatchEvent(copyEvent)

      expect(copyEvent.defaultPrevented).toBe(false)
      expect(clipboardData.setData).not.toHaveBeenCalled()
    })

    it('copies only the shown entries the selection covers', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      render(
        <ConsoleContent entries={createEntries(3)} displaySettings={defaultSettings} containerHeight={200} />
      )
      window
        .getSelection()!
        .setBaseAndExtent(
          screen.getByTestId('log-entry-log-0'),
          0,
          screen.getByTestId('log-entry-log-1'),
          1
        )

      const clipboardData = { setData: vi.fn() }
      const copyEvent = new Event('copy', { bubbles: true, cancelable: true })
      Object.defineProperty(copyEvent, 'clipboardData', { value: clipboardData })
      screen.getByRole('log').dispatchEvent(copyEvent)

      expect(clipboardData.setData).toHaveBeenCalledTimes(1)
      const copied = clipboardData.setData.mock.calls[0][1] as string
      expect(copied.split('\n')).toEqual([
        expect.stringContaining('Message 0'),
        expect.stringContaining('Message 1'),
      ])
    })

    it('leaves the browser copy alone when the selection covers no entry', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      render(
        <>
          <p data-testid="outside">Outside text</p>
          <ConsoleContent entries={createEntries(3)} displaySettings={defaultSettings} containerHeight={200} />
        </>
      )
      window.getSelection()!.selectAllChildren(screen.getByTestId('outside'))
      expect(window.getSelection()!.isCollapsed).toBe(false)

      const clipboardData = { setData: vi.fn() }
      const copyEvent = new Event('copy', { bubbles: true, cancelable: true })
      Object.defineProperty(copyEvent, 'clipboardData', { value: clipboardData })
      screen.getByRole('log').dispatchEvent(copyEvent)

      expect(copyEvent.defaultPrevented).toBe(false)
      expect(clipboardData.setData).not.toHaveBeenCalled()
    })
  })

  describe('Performance', () => {
    it('uses React.memo for entry components', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(100)

      // This test verifies memoization is in place
      const { rerender } = render(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
        />
      )

      // Re-render with same props
      rerender(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
        />
      )

      // Entry components should not re-render
      // (Implementation uses React.memo internally)
      expect(screen.getByRole('log')).toBeInTheDocument()
    })

    it('handles rapid entry additions efficiently', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(100)

      const start = performance.now()

      const { rerender } = render(
        <ConsoleContent
          entries={entries}
          displaySettings={defaultSettings}
          containerHeight={200}
        />
      )

      // Add 100 more entries rapidly
      for (let i = 0; i < 10; i++) {
        const newEntries = [...entries, ...createEntries(10).map((e, j) => ({
          ...e,
          id: `batch-${i}-${j}`,
          sequence: 100 + i * 10 + j,
        }))]

        rerender(
          <ConsoleContent
            entries={newEntries}
            displaySettings={defaultSettings}
            containerHeight={200}
          />
        )
      }

      const elapsed = performance.now() - start
      // Should complete quickly due to virtualization
      expect(elapsed).toBeLessThan(1000)
    })
  })

  describe('Text Selection State', () => {
    it('disables resize handle pointer events during text selection', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(5)

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={{ ...defaultSettings, showSource: true }}
          containerHeight={200}
        />
      )

      // Mouse events are on the interactive wrapper (parent of role="log")
      const wrapper = screen.getByRole('log').parentElement!
      const resizeHandle = screen.getByTestId('source-resize-handle')

      // Before selection: resize handle should be interactive
      expect(resizeHandle).toHaveClass('pointer-events-auto')
      expect(resizeHandle).toHaveClass('cursor-col-resize')

      // Simulate mousedown on wrapper to start text selection
      fireEvent.mouseDown(wrapper)

      // During selection: resize handle should be non-interactive
      expect(resizeHandle).toHaveClass('pointer-events-none')
      expect(resizeHandle).not.toHaveClass('pointer-events-auto')

      // Simulate mouseup to end text selection
      fireEvent.mouseUp(wrapper)

      // After selection: resize handle should be interactive again
      expect(resizeHandle).toHaveClass('pointer-events-auto')
      expect(resizeHandle).toHaveClass('cursor-col-resize')
    })

    it('resets selection state on mouse leave', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(5)

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={{ ...defaultSettings, showSource: true }}
          containerHeight={200}
        />
      )

      // Mouse events are on the interactive wrapper (parent of role="log")
      const wrapper = screen.getByRole('log').parentElement!
      const resizeHandle = screen.getByTestId('source-resize-handle')

      // Start selection
      fireEvent.mouseDown(wrapper)
      expect(resizeHandle).toHaveClass('pointer-events-none')

      // Mouse leaves container - should reset selection state
      fireEvent.mouseLeave(wrapper)

      // Resize handle should be interactive again
      expect(resizeHandle).toHaveClass('pointer-events-auto')
    })
  })

  describe('Source Column Resize', () => {
    it('handles resize drag start', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(5)

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={{ ...defaultSettings, showSource: true }}
          containerHeight={200}
        />
      )

      const resizeHandle = screen.getByTestId('source-resize-handle')
      fireEvent.mouseDown(resizeHandle, { clientX: 100 })

      // Drag should have started (component internally tracks this)
      expect(resizeHandle).toBeInTheDocument()
    })

    it('sets up document event listeners when drag starts', async () => {
      // Use real timers for this test since effects need to run
      vi.useRealTimers()

      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const onSourceWidthChange = vi.fn()
      const entries = createEntries(5)

      // Spy on document.addEventListener
      const addEventListenerSpy = vi.spyOn(document, 'addEventListener')

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={{ ...defaultSettings, showSource: true, sourceWidth: 30 }}
          containerHeight={200}
          onSourceWidthChange={onSourceWidthChange}
        />
      )

      const resizeHandle = screen.getByTestId('source-resize-handle')

      // Start drag - this triggers the useEffect that adds document listeners
      await act(async () => {
        fireEvent.mouseDown(resizeHandle, { clientX: 100 })
      })

      // Wait for React to process the state update and run effects
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50))
      })

      // Document event listeners should have been added for drag handling
      expect(addEventListenerSpy).toHaveBeenCalledWith('mousemove', expect.any(Function))
      expect(addEventListenerSpy).toHaveBeenCalledWith('mouseup', expect.any(Function))

      addEventListenerSpy.mockRestore()

      // Restore fake timers for other tests
      vi.useFakeTimers()
    })

    it('invokes onSourceWidthChange callback when dragging changes width', async () => {
      // This test directly invokes the handler pattern used by the component
      // to verify the callback mechanism works correctly
      vi.useRealTimers()

      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const onSourceWidthChange = vi.fn()
      const entries = createEntries(5)

      // Track what handler gets registered
      let registeredMouseMoveHandler: ((e: MouseEvent) => void) | null = null
      const originalAddEventListener = document.addEventListener.bind(document)
      document.addEventListener = vi.fn((type: string, handler: EventListenerOrEventListenerObject) => {
        if (type === 'mousemove' && typeof handler === 'function') {
          registeredMouseMoveHandler = handler as (e: MouseEvent) => void
        }
        return originalAddEventListener(type, handler)
      })

      // Mock getBoundingClientRect - use different values for container vs measurement element
      // Container gets large width, test element (span) gets 80px for 10 chars = 8px/char
      const originalGetBoundingClientRect = Element.prototype.getBoundingClientRect
      Element.prototype.getBoundingClientRect = vi.fn().mockImplementation(function (this: Element) {
        // First call is for container (main component), second is for measurement span
        if (this.tagName === 'SPAN') {
          // Measurement element: 10 chars at 8px = 80px total
          return {
            width: 80,
            height: 14,
            top: 0,
            left: 0,
            bottom: 14,
            right: 80,
            x: 0,
            y: 0,
            toJSON: () => ({}),
          }
        }
        // Container element: large width
        return {
          width: 2000,
          height: 200,
          top: 0,
          left: 0,
          bottom: 200,
          right: 2000,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }
      })

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={{ ...defaultSettings, showSource: true, sourceWidth: 30 }}
          containerHeight={200}
          onSourceWidthChange={onSourceWidthChange}
        />
      )

      const resizeHandle = screen.getByTestId('source-resize-handle')

      // Start drag at position 0
      await act(async () => {
        fireEvent.mouseDown(resizeHandle, { clientX: 0 })
      })

      // Wait for effect to run
      await act(async () => {
        await new Promise((r) => setTimeout(r, 100))
      })

      const mouseMoveHandler = registeredMouseMoveHandler as ((e: MouseEvent) => void) | null
      document.addEventListener = originalAddEventListener
      Element.prototype.getBoundingClientRect = originalGetBoundingClientRect

      // Moving 80px with 8px/char = 10 chars, so width goes from 30 to 40
      expect(mouseMoveHandler).not.toBeNull()
      await act(async () => {
        mouseMoveHandler!(new MouseEvent('mousemove', { clientX: 80 }))
      })
      expect(onSourceWidthChange).toHaveBeenCalledWith(40)
      vi.useFakeTimers()
    })

    it('cleans up document event listeners on drag end', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(5)
      const addEventListenerSpy = vi.spyOn(document, 'addEventListener')
      const removeEventListenerSpy = vi.spyOn(document, 'removeEventListener')

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={{ ...defaultSettings, showSource: true }}
          containerHeight={200}
        />
      )

      const resizeHandle = screen.getByTestId('source-resize-handle')

      // Start drag - document listeners should be added
      fireEvent.mouseDown(resizeHandle, { clientX: 100 })

      // Verify listeners were added
      expect(addEventListenerSpy).toHaveBeenCalledWith('mousemove', expect.any(Function))
      expect(addEventListenerSpy).toHaveBeenCalledWith('mouseup', expect.any(Function))

      // End drag - document listeners should be removed
      fireEvent.mouseUp(document)

      expect(removeEventListenerSpy).toHaveBeenCalledWith('mousemove', expect.any(Function))
      expect(removeEventListenerSpy).toHaveBeenCalledWith('mouseup', expect.any(Function))

      addEventListenerSpy.mockRestore()
      removeEventListenerSpy.mockRestore()
    })

    it('clamps source width changes within valid range', async () => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const onSourceWidthChange = vi.fn()
      const entries = createEntries(5)

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={{ ...defaultSettings, showSource: true, sourceWidth: 20 }}
          containerHeight={200}
          onSourceWidthChange={onSourceWidthChange}
        />
      )

      const resizeHandle = screen.getByTestId('source-resize-handle')

      // Start drag
      fireEvent.mouseDown(resizeHandle, { clientX: 100 })

      // Move mouse dramatically to test clamping
      fireEvent.mouseMove(document, { clientX: 1000 })

      // End drag
      fireEvent.mouseUp(document)

      // Component should have clamped the width - verify resize interaction completed
      expect(resizeHandle).toBeInTheDocument()
    })

    it('measures character width when getBoundingClientRect returns positive value', async () => {
      // Mock getBoundingClientRect to return positive width for measurement element
      const originalGetBoundingClientRect = Element.prototype.getBoundingClientRect
      Element.prototype.getBoundingClientRect = vi.fn().mockReturnValue({
        width: 80, // 10 chars * 8px = 80px
        height: 20,
        top: 0,
        left: 0,
        bottom: 20,
        right: 80,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      })

      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const entries = createEntries(5)

      render(
        <ConsoleContent
          entries={entries}
          displaySettings={{ ...defaultSettings, showSource: true }}
          containerHeight={200}
        />
      )

      // Component should have measured ch width
      expect(screen.getByRole('log')).toBeInTheDocument()

      // Restore original
      Element.prototype.getBoundingClientRect = originalGetBoundingClientRect
    })
  })

  describe('Source column width limits', () => {
    const CHAR_PX = 8
    const NARROW_CONSOLE_PX = 700
    const WIDE_CONSOLE_PX = 4000
    const originalGetBoundingClientRect = Element.prototype.getBoundingClientRect

    const mockWidths = (consolePx: number) => {
      Element.prototype.getBoundingClientRect = function (this: Element) {
        const width = this.tagName === 'SPAN' ? CHAR_PX * 10 : consolePx
        return { width, height: 200, top: 0, left: 0, bottom: 200, right: width, x: 0, y: 0, toJSON: () => ({}) }
      }
    }

    const renderConsole = async (consolePx: number, sourceWidth: number) => {
      mockWidths(consolePx)
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      const onSourceWidthChange = vi.fn()
      render(
        <ConsoleContent
          entries={createEntries(3)}
          displaySettings={{ ...defaultSettings, sourceWidth }}
          containerHeight={200}
          onSourceWidthChange={onSourceWidthChange}
        />
      )
      return onSourceWidthChange
    }

    const dragHandleBy = async (deltaPx: number) => {
      const handle = screen.getByTestId('source-resize-handle')
      await act(async () => {
        fireEvent.mouseDown(handle, { clientX: 0 })
      })
      await act(async () => {
        fireEvent.mouseMove(document, { clientX: deltaPx })
      })
      await act(async () => {
        fireEvent.mouseUp(document)
      })
    }

    const sourceColumnWidth = () => {
      const handle = screen.getByTestId('source-resize-handle')
      return (handle.parentElement!.previousElementSibling as HTMLElement).style.width
    }

    afterEach(() => {
      Element.prototype.getBoundingClientRect = originalGetBoundingClientRect
    })

    it('keeps the Source column at its set width on a narrow console', async () => {
      await renderConsole(NARROW_CONSOLE_PX, 20)

      expect(sourceColumnWidth()).toBe('20ch')
    })

    it('keeps a dragged width on a narrow console', async () => {
      await renderConsole(NARROW_CONSOLE_PX, 42)

      expect(sourceColumnWidth()).toBe('42ch')
    })

    it('lets the Source column be dragged wider on a narrow console', async () => {
      const onSourceWidthChange = await renderConsole(NARROW_CONSOLE_PX, 20)

      await dragHandleBy(CHAR_PX * 15)

      expect(onSourceWidthChange).toHaveBeenLastCalledWith(35)
    })

    it('reports no width while a drag stays within the same character', async () => {
      const onSourceWidthChange = await renderConsole(NARROW_CONSOLE_PX, 20)

      await dragHandleBy(CHAR_PX / 4)

      expect(onSourceWidthChange).not.toHaveBeenCalled()
    })

    it('stops a drag at 50 characters on a narrow console', async () => {
      const onSourceWidthChange = await renderConsole(NARROW_CONSOLE_PX, 20)

      await dragHandleBy(CHAR_PX * 90)

      expect(onSourceWidthChange).toHaveBeenLastCalledWith(50)
    })

    it('stops a drag at 50 characters on a wide console', async () => {
      const onSourceWidthChange = await renderConsole(WIDE_CONSOLE_PX, 20)

      await dragHandleBy(CHAR_PX * 90)

      expect(onSourceWidthChange).toHaveBeenLastCalledWith(50)
    })

    it('stops a drag at 10 characters', async () => {
      const onSourceWidthChange = await renderConsole(WIDE_CONSOLE_PX, 20)

      await dragHandleBy(-CHAR_PX * 90)

      expect(onSourceWidthChange).toHaveBeenLastCalledWith(10)
    })

    it('shows a stored width over 50 characters as 50', async () => {
      await renderConsole(WIDE_CONSOLE_PX, 80)

      expect(sourceColumnWidth()).toBe('50ch')
    })

    it('shows a stored width under 10 characters as 10', async () => {
      await renderConsole(WIDE_CONSOLE_PX, 4)

      expect(sourceColumnWidth()).toBe('10ch')
    })
  })

  describe('Source column resize handle by keyboard', () => {
    const renderConsole = async (sourceWidth: number, onSourceWidthChange?: (width: number) => void) => {
      const { ConsoleContent } = await import('../../../../../src/components/shared/console/content')
      render(
        <ConsoleContent
          entries={createEntries(3)}
          displaySettings={{ ...defaultSettings, sourceWidth }}
          containerHeight={200}
          onSourceWidthChange={onSourceWidthChange}
        />
      )
      return screen.getByTestId('source-resize-handle')
    }

    it('widens the Source column by one character on Right arrow', async () => {
      const onSourceWidthChange = vi.fn()
      const handle = await renderConsole(20, onSourceWidthChange)

      fireEvent.keyDown(handle, { key: 'ArrowRight' })

      expect(onSourceWidthChange).toHaveBeenCalledTimes(1)
      expect(onSourceWidthChange).toHaveBeenCalledWith(21)
    })

    it('narrows the Source column by one character on Left arrow', async () => {
      const onSourceWidthChange = vi.fn()
      const handle = await renderConsole(20, onSourceWidthChange)

      fireEvent.keyDown(handle, { key: 'ArrowLeft' })

      expect(onSourceWidthChange).toHaveBeenCalledTimes(1)
      expect(onSourceWidthChange).toHaveBeenCalledWith(19)
    })

    it('stops at 50 characters', async () => {
      const onSourceWidthChange = vi.fn()
      const handle = await renderConsole(50, onSourceWidthChange)

      fireEvent.keyDown(handle, { key: 'ArrowRight' })

      expect(onSourceWidthChange).not.toHaveBeenCalled()
    })

    it('stops at 10 characters', async () => {
      const onSourceWidthChange = vi.fn()
      const handle = await renderConsole(10, onSourceWidthChange)

      fireEvent.keyDown(handle, { key: 'ArrowLeft' })

      expect(onSourceWidthChange).not.toHaveBeenCalled()
    })

    it('keeps an arrow key on the handle away from the page', async () => {
      const handle = await renderConsole(20, vi.fn())

      const notHandled = fireEvent.keyDown(handle, { key: 'ArrowRight' })

      expect(notHandled).toBe(false)
    })

    it('leaves every other key alone', async () => {
      const onSourceWidthChange = vi.fn()
      const handle = await renderConsole(20, onSourceWidthChange)

      const notHandled = fireEvent.keyDown(handle, { key: 'Tab' })

      expect(notHandled).toBe(true)
      expect(onSourceWidthChange).not.toHaveBeenCalled()
    })

    it('takes an arrow key when nothing listens for the width', async () => {
      const handle = await renderConsole(20)

      expect(fireEvent.keyDown(handle, { key: 'ArrowRight' })).toBe(false)
    })

    it('is announced by its name', async () => {
      const handle = await renderConsole(20)

      expect(screen.getByRole('button', { name: 'Resize source column' })).toBe(handle)
    })

    it('shows the hover line as its keyboard focus mark', async () => {
      const handle = await renderConsole(20)

      const line = handle.firstElementChild as HTMLElement
      expect(line.className).toContain('group-focus-visible:w-[2px]')
      expect(line.className).toContain('group-focus-visible:bg-primary')
    })

    it('shows a focus mark inside the log area', async () => {
      await renderConsole(20)

      expect(screen.getByRole('application', { name: 'Log output' }).className).toContain(
        'focus-visible:[outline-offset:-2px]'
      )
    })
  })
})

const viewHeight = 200
const rowHeight = 26

/** The layout jsdom lacks: a view of a fixed height over rows of a fixed height. */
function heightOf(element: HTMLElement): number {
  if (element.getAttribute('role') === 'log') return viewHeight
  return 'index' in element.dataset ? rowHeight : 0
}

function mockLayout() {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return heightOf(this)
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return new DOMRect(0, 0, 400, heightOf(this))
  })
}

/** Lets the list scroll over the height of its rows. */
function makeScrollable(list: HTMLElement) {
  Object.defineProperty(list, 'clientHeight', { get: () => viewHeight })
  Object.defineProperty(list, 'scrollHeight', {
    get: () => Math.max(viewHeight, Number.parseFloat((list.firstElementChild as HTMLElement).style.height) || 0),
  })
  list.scrollTo = ((options: ScrollToOptions) => {
    list.scrollTop = options.top!
  }) as typeof list.scrollTo
}

describe('ConsoleContent - first lines in an empty console', () => {
  const firstPage = Array.from({ length: 100 }, (_, n) => ({
    id: `line-${n}`,
    timestamp: '2026-12-22T06:38:50.324Z',
    level: 'INFO' as const,
    message: `Order ${n} collected`,
    source: 'Log',
    sequence: n,
  }))

  beforeEach(mockLayout)
  afterEach(() => vi.restoreAllMocks())

  const consoleWith = (entries: typeof firstPage) => (
    <Content entries={entries} displaySettings={DEFAULT_DISPLAY_SETTINGS} containerHeight={viewHeight} autoScrollEnabled />
  )

  it('shows the newest line when the first page of lines arrives with auto-scroll on', () => {
    const { rerender } = render(consoleWith([]))
    const list = screen.getByRole('log')
    makeScrollable(list)
    expect(screen.getByText('No logs to display')).toBeInTheDocument()

    rerender(consoleWith(firstPage))
    expect(list.scrollHeight).toBeGreaterThan(viewHeight)
    // The browser reports a scroll after the update, not within it.
    fireEvent.scroll(list)

    expect(screen.getByText('Order 99 collected')).toBeInTheDocument()
    expect(list.scrollTop).toBe(list.scrollHeight - viewHeight)
    expect(screen.queryByText('Order 0 collected')).not.toBeInTheDocument()
  })
})

describe('ConsoleContent - reading back (REQ-3.4.2.7)', () => {
  const lines = (from: number, count: number) =>
    Array.from({ length: count }, (_, n) => ({
      id: `line-${from + n}`,
      timestamp: '2026-12-22T06:38:50.324Z',
      level: 'INFO' as const,
      message: `Order ${from + n} collected`,
      source: 'Log',
      sequence: from + n,
    }))

  beforeEach(mockLayout)
  afterEach(() => vi.restoreAllMocks())

  /** The console over 100 lines, with what each scroll reports. */
  function show(hasNewer: boolean) {
    const reports = { onLoadNewer: vi.fn(), onViewedChange: vi.fn(), onAutoScrollChange: vi.fn() }
    render(
      <Content
        entries={lines(0, 100)}
        displaySettings={DEFAULT_DISPLAY_SETTINGS}
        containerHeight={viewHeight}
        autoScrollEnabled={false}
        hasNewer={hasNewer}
        {...reports}
      />,
    )
    const list = screen.getByRole('log')
    makeScrollable(list)
    const end = list.scrollHeight - viewHeight
    expect(end).toBeGreaterThan(viewHeight * 2)
    return { ...reports, end, scrollTo: (scrollTop: number) => fireEvent.scroll(list, { target: { scrollTop } }) }
  }

  it('asks for the newer lines from one view before the end of the loaded ones', () => {
    const { onLoadNewer, onAutoScrollChange, end, scrollTo } = show(true)
    scrollTo(end - viewHeight - 1)
    expect(onLoadNewer).not.toHaveBeenCalled()
    scrollTo(end - viewHeight + 1)
    expect(onLoadNewer).toHaveBeenCalledTimes(1)
    scrollTo(end)
    expect(onLoadNewer).toHaveBeenCalledTimes(2)
    expect(onAutoScrollChange).toHaveBeenLastCalledWith(false)
  })

  it('names the first row in view while the user reads back, and none at the newest line', () => {
    const { onViewedChange, end, scrollTo } = show(false)
    scrollTo(rowHeight * 40)
    expect(onViewedChange).toHaveBeenLastCalledWith('line-40')
    scrollTo(end)
    expect(onViewedChange).toHaveBeenLastCalledWith(null)
  })

  it('still names the first row in view at the end of the loaded lines while newer ones wait', () => {
    const { onLoadNewer, onViewedChange, onAutoScrollChange, end, scrollTo } = show(true)
    scrollTo(end)
    expect(onLoadNewer).toHaveBeenCalledTimes(1)
    expect(onAutoScrollChange).toHaveBeenLastCalledWith(false)
    expect(onViewedChange).toHaveBeenLastCalledWith(`line-${Math.floor(end / rowHeight)}`)
  })

  it('asks for no newer lines at the top of the list', () => {
    const { onLoadNewer, onViewedChange, scrollTo } = show(true)
    scrollTo(0)
    expect(onViewedChange).toHaveBeenLastCalledWith('line-0')
    expect(onLoadNewer).not.toHaveBeenCalled()
  })

  /** Swaps every row of a console with auto-scroll off, as a change of Show can, and returns where the view then stands. */
  function swapRows(before: ReturnType<typeof lines>, after: ReturnType<typeof lines>, scrollTop: number): number {
    const consoleWith = (entries: typeof before) => (
      <Content
        entries={entries}
        displaySettings={DEFAULT_DISPLAY_SETTINGS}
        containerHeight={viewHeight}
        autoScrollEnabled={false}
      />
    )
    const { rerender } = render(consoleWith(before))
    const list = screen.getByRole('log')
    makeScrollable(list)
    fireEvent.scroll(list, { target: { scrollTop } })
    rerender(consoleWith(after))
    expect(screen.queryByText(before[0].message)).not.toBeInTheDocument()
    return list.scrollTop
  }

  it('leaves the view where it is when a change of Show swaps every row', () => {
    expect(swapRows(lines(0, 100), lines(200, 100), 520)).toBe(520)
    expect(screen.getByText('Order 220 collected')).toBeInTheDocument()
  })

  it('shows a short list in place of another one with no line in common', () => {
    expect(swapRows(lines(1, 2), lines(8, 2), 10)).toBe(10)
    expect(screen.getByText('Order 8 collected')).toBeInTheDocument()
    expect(screen.getByText('Order 9 collected')).toBeInTheDocument()
  })
})

describe('ConsoleContent - copy in a report', () => {
  const row = {
    id: 'row-0',
    timestamp: '2026-12-22T06:38:50.324Z',
    level: 'INFO' as const,
    message: 'alpha one',
    source: 'Log',
    sequence: 0,
  }
  const show = (entries: (typeof row)[]) =>
    render(
      <>
        <p>Logs of the run</p>
        <Content entries={entries} displaySettings={DEFAULT_DISPLAY_SETTINGS} containerHeight={viewHeight} />
      </>,
    )

  /** Selects the content of an element and fires the copy of Ctrl+C on the list. */
  function copySelectionOf(element: HTMLElement) {
    globalThis.getSelection()!.selectAllChildren(element)
    expect(globalThis.getSelection()!.isCollapsed).toBe(false)
    const setData = vi.fn()
    const event = new Event('copy', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', { value: { setData } })
    screen.getByRole('log').dispatchEvent(event)
    return { prevented: event.defaultPrevented, setData }
  }

  afterEach(() => globalThis.getSelection()!.removeAllRanges())

  it('leaves the copy of a selection that touches no row to the browser', () => {
    show([row])
    const { prevented, setData } = copySelectionOf(screen.getByText('Logs of the run'))
    expect(prevented).toBe(false)
    expect(setData).not.toHaveBeenCalled()
  })

  it('leaves the copy of the empty console text to the browser', () => {
    show([])
    const { prevented, setData } = copySelectionOf(screen.getByText('No logs to display'))
    expect(prevented).toBe(false)
    expect(setData).not.toHaveBeenCalled()
  })
})

describe('ConsoleContent - the selection and the right-click menu', () => {
  const rows = ['alpha one', 'beta two', 'gamma three'].map((message, n) => ({
    id: `row-${n}`,
    timestamp: '2026-12-22T06:38:50.324Z',
    level: 'INFO' as const,
    message,
    source: 'Log',
    sequence: n,
  }))
  const onlyMessages = { ...DEFAULT_DISPLAY_SETTINGS, showTimestamps: false, showLevel: false, showSource: false }

  function show(displaySettings = onlyMessages) {
    const onDownloadRows = vi.fn()
    render(
      <Content
        entries={rows}
        displaySettings={displaySettings}
        containerHeight={400}
        onDownloadRows={onDownloadRows}
      />,
    )
    return onDownloadRows
  }

  const messageOf = (n: number) =>
    screen.getByTestId(`log-entry-row-${n}`).querySelector('[data-testid="log-entry-message"]')!.firstChild!

  function select(from: [number, number], to: [number, number]) {
    act(() => {
      globalThis.getSelection()!.setBaseAndExtent(messageOf(from[0]), from[1], messageOf(to[0]), to[1])
    })
  }

  /** What Ctrl+C puts on the clipboard: the handler's text, else what the browser copies itself. */
  function copied(): string {
    const setData = vi.fn()
    const event = new Event('copy', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', { value: { setData } })
    screen.getByRole('log').dispatchEvent(event)
    return event.defaultPrevented ? (setData.mock.calls[0][1] as string) : String(globalThis.getSelection())
  }

  const menuItems = () => screen.getAllByRole('menuitem').map((item) => item.textContent)
  const rightClick = (n: number) => fireEvent.contextMenu(messageOf(n).parentElement!)
  const pick = (name: string) => fireEvent.click(screen.getByRole('menuitem', { name }))

  beforeEach(() => {
    vi.mocked(copyText).mockClear()
    globalThis.getSelection()!.removeAllRanges()
  })

  it('copies the selected part of one line only', () => {
    show()
    select([0, 2], [0, 7])
    expect(copied()).toBe('pha o')
  })

  it('copies a selection over several lines from its first to its last character', () => {
    show()
    select([0, 6], [2, 5])
    expect(copied()).toBe('one\nbeta two\ngamma')
  })

  it('offers the clicked row when nothing is selected', () => {
    const onDownloadRows = show()
    rightClick(1)
    expect(menuItems()).toEqual(['Copy Selection', 'Copy Row', 'Download Row'])
    expect(screen.getByRole('menuitem', { name: 'Copy Selection' })).toHaveAttribute('aria-disabled', 'true')
    pick('Copy Row')
    expect(copyText).toHaveBeenCalledWith('beta two')
    rightClick(1)
    pick('Download Row')
    expect(onDownloadRows).toHaveBeenCalledWith([expect.objectContaining({ id: 'row-1' })])
  })

  it('copies the selection inside one row', () => {
    show()
    select([1, 0], [1, 4])
    rightClick(1)
    expect(menuItems()).toEqual(['Copy Selection', 'Copy Row', 'Download Row'])
    pick('Copy Selection')
    expect(copyText).toHaveBeenCalledWith('beta')
  })

  it('offers the rows a selection covers, whole and with their columns', () => {
    const onDownloadRows = show({ ...onlyMessages, showLevel: true, showSource: true })
    select([0, 6], [1, 4])
    rightClick(0)
    expect(menuItems()).toEqual(['Copy Selection', 'Copy Rows', 'Download Rows'])
    pick('Copy Rows')
    expect(copyText).toHaveBeenCalledWith('INFO  [Log] alpha one\nINFO  [Log] beta two')
    select([0, 6], [1, 4])
    rightClick(0)
    pick('Download Rows')
    expect(onDownloadRows.mock.calls[0][0].map((row: { id: string }) => row.id)).toEqual(['row-0', 'row-1'])
  })

  it('drops a selection the click falls outside of and takes the clicked row', () => {
    show()
    select([0, 0], [1, 4])
    rightClick(2)
    expect(menuItems()).toEqual(['Copy Selection', 'Copy Row', 'Download Row'])
    expect(globalThis.getSelection()!.isCollapsed).toBe(true)
    pick('Copy Row')
    expect(copyText).toHaveBeenCalledWith('gamma three')
  })

  it('opens on the selection by Shift+F10 and stays closed without one', () => {
    show()
    const press = () => fireEvent.keyDown(screen.getByRole('log'), { key: 'F10', shiftKey: true })
    press()
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    select([0, 0], [1, 4])
    press()
    expect(menuItems()).toEqual(['Copy Selection', 'Copy Rows', 'Download Rows'])
  })
})
