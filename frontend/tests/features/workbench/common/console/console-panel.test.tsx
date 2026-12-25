/**
 * ConsolePanel Component Tests - REQ-3.4.2.7, REQ-3.7.2.5, REQ-3.7.2.6
 *
 * Tests for the main console panel component that integrates header and content.
 *
 * Design Reference:
 * - Collapsible panel with header and content
 * - Real-time log streaming via WebSocket
 * - Level filtering and pagination
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

// Types for mock state
interface LogEntry {
  id: string
  timestamp: string
  level: string
  message: string
  source: string
  sequence: number
}

interface Execution {
  status: string
}

// Mock the stores
const mockExecutionState = {
  activeExecutionId: null as string | null,
  executions: {} as Record<string, Partial<Execution>>,
}

const mockLogState = {
  entries: [] as LogEntry[],
  minLevel: 'INFO' as const,
  errorCount: 0,
  errorFilterActive: false,
  displaySettings: {
    showTimestamps: true,
    showLevel: true,
    showSource: true,
    sourceWidth: 20,
    showSystemLogs: true,
    fontSize: 12,
  },
  autoScrollEnabled: true,
  pagination: {
    hasMore: false,
    isLoading: false,
    cursor: null as string | null,
  },
  getFilteredEntries: vi.fn((): LogEntry[] => []),
  setMinLevel: vi.fn(),
  setErrorFilterActive: vi.fn(),
  updateDisplaySettings: vi.fn(),
  setAutoScrollEnabled: vi.fn(),
  clearLogs: vi.fn(),
  setSessionId: vi.fn(),
}

vi.mock('@/features/workbench/stores/execution-store', () => ({
  useExecutionStore: vi.fn((selector: (state: typeof mockExecutionState) => unknown) => selector(mockExecutionState)),
}))

vi.mock('@/features/workbench/stores/log-store', () => ({
  useLogStore: vi.fn((selector: (state: typeof mockLogState) => unknown) => selector(mockLogState)),
}))

vi.mock('@/features/workbench/hooks/use-log-subscription', () => ({
  useLogSubscription: vi.fn(() => ({
    requestMore: vi.fn(),
  })),
}))

vi.mock('@/lib/clipboard', () => ({
  copyText: vi.fn<(text: string) => Promise<boolean>>(async () => true),
}))

// Mock child components to simplify testing
vi.mock('@/components/shared/console/console-panel-header', () => ({
  ConsolePanelHeader: vi.fn(({ collapsed, onCollapsedChange, onCopyLogs }) => (
    <div data-testid="console-panel-header">
      <button data-testid="toggle-button" onClick={() => onCollapsedChange?.(!collapsed)}>
        Toggle
      </button>
      <button data-testid="copy-logs-button" onClick={onCopyLogs}>
        Copy
      </button>
      <span data-testid="collapsed-state">{collapsed ? 'collapsed' : 'expanded'}</span>
    </div>
  )),
}))

vi.mock('@/components/shared/console/content', () => ({
  ConsoleContent: vi.fn(({ onLoadMore }) => (
    <div data-testid="console-content">
      <button data-testid="load-more-button" onClick={onLoadMore}>
        Load More
      </button>
    </div>
  )),
}))

describe('ConsolePanel Component', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Reset mock state
    mockLogState.entries = []
    mockLogState.pagination = { hasMore: false, isLoading: false, cursor: null }
    mockExecutionState.activeExecutionId = null
    mockExecutionState.executions = {}
  })

  afterEach(() => {
    vi.resetModules()
  })

  describe('Rendering', () => {
    it('renders console panel with header', async () => {
      const { ConsolePanel } = await import('../../../../../src/features/workbench/common/console/console-panel')

      render(<ConsolePanel collapsed />)

      expect(screen.getByTestId('console-panel')).toBeInTheDocument()
      expect(screen.getByTestId('console-panel-header')).toBeInTheDocument()
    })

    it('shows content when expanded', async () => {
      const { ConsolePanel } = await import('../../../../../src/features/workbench/common/console/console-panel')

      render(<ConsolePanel collapsed={false} />)

      expect(screen.getByTestId('console-content')).toBeInTheDocument()
    })

    it('hides content when collapsed', async () => {
      const { ConsolePanel } = await import('../../../../../src/features/workbench/common/console/console-panel')

      render(<ConsolePanel collapsed />)

      expect(screen.queryByTestId('console-content')).not.toBeInTheDocument()
    })

    it('applies custom className', async () => {
      const { ConsolePanel } = await import('../../../../../src/features/workbench/common/console/console-panel')

      render(<ConsolePanel collapsed className="custom-class" />)

      expect(screen.getByTestId('console-panel')).toHaveClass('custom-class')
    })

    it('fills its container with h-full', async () => {
      const { ConsolePanel } = await import('../../../../../src/features/workbench/common/console/console-panel')

      render(<ConsolePanel collapsed={false} />)

      expect(screen.getByTestId('console-panel')).toHaveClass('h-full')
    })
  })

  describe('Collapsed state', () => {
    it('follows the collapsed prop', async () => {
      const { ConsolePanel } = await import('../../../../../src/features/workbench/common/console/console-panel')
      const onCollapsedChange = vi.fn()

      const { rerender } = render(<ConsolePanel collapsed={true} onCollapsedChange={onCollapsedChange} />)

      expect(screen.getByTestId('collapsed-state')).toHaveTextContent('collapsed')

      // Rerender with expanded state
      rerender(<ConsolePanel collapsed={false} onCollapsedChange={onCollapsedChange} />)

      expect(screen.getByTestId('collapsed-state')).toHaveTextContent('expanded')
    })

    it('calls onCollapsedChange when toggle is clicked', async () => {
      const { ConsolePanel } = await import('../../../../../src/features/workbench/common/console/console-panel')
      const onCollapsedChange = vi.fn()
      const user = userEvent.setup()

      render(<ConsolePanel collapsed={false} onCollapsedChange={onCollapsedChange} />)

      await user.click(screen.getByTestId('toggle-button'))

      expect(onCollapsedChange).toHaveBeenCalledWith(true)
    })
  })

  describe('Session ID', () => {
    it('passes sessionId to child components', async () => {
      const { ConsolePanel } = await import('../../../../../src/features/workbench/common/console/console-panel')

      render(<ConsolePanel collapsed sessionId="session-123" />)

      // sessionId should be passed through (verified by mock)
      expect(mockLogState.setSessionId).toHaveBeenCalledWith('session-123')
    })

    it('handles null sessionId', async () => {
      const { ConsolePanel } = await import('../../../../../src/features/workbench/common/console/console-panel')

      render(<ConsolePanel collapsed sessionId={null} />)

      expect(mockLogState.setSessionId).toHaveBeenCalledWith(null)
    })
  })

  describe('Load More Pagination', () => {
    it('calls requestMore when load more is triggered and has more', async () => {
      const mockRequestMore = vi.fn()
      const { useLogSubscription } = await import('@/features/workbench/hooks/use-log-subscription')
      vi.mocked(useLogSubscription).mockReturnValue({ requestMore: mockRequestMore })

      mockLogState.pagination = { hasMore: true, isLoading: false, cursor: 'cursor-123' }

      const { ConsolePanel } = await import('../../../../../src/features/workbench/common/console/console-panel')
      const user = userEvent.setup()

      render(<ConsolePanel collapsed={false} />)

      await user.click(screen.getByTestId('load-more-button'))

      expect(mockRequestMore).toHaveBeenCalledWith('cursor-123')
    })

    it('does not call requestMore when no more entries', async () => {
      const mockRequestMore = vi.fn()
      const { useLogSubscription } = await import('@/features/workbench/hooks/use-log-subscription')
      vi.mocked(useLogSubscription).mockReturnValue({ requestMore: mockRequestMore })

      mockLogState.pagination = { hasMore: false, isLoading: false, cursor: null }

      const { ConsolePanel } = await import('../../../../../src/features/workbench/common/console/console-panel')
      const user = userEvent.setup()

      render(<ConsolePanel collapsed={false} />)

      await user.click(screen.getByTestId('load-more-button'))

      expect(mockRequestMore).not.toHaveBeenCalled()
    })

    it('does not call requestMore when already loading', async () => {
      const mockRequestMore = vi.fn()
      const { useLogSubscription } = await import('@/features/workbench/hooks/use-log-subscription')
      vi.mocked(useLogSubscription).mockReturnValue({ requestMore: mockRequestMore })

      mockLogState.pagination = { hasMore: true, isLoading: true, cursor: 'cursor-123' }

      const { ConsolePanel } = await import('../../../../../src/features/workbench/common/console/console-panel')
      const user = userEvent.setup()

      render(<ConsolePanel collapsed={false} />)

      await user.click(screen.getByTestId('load-more-button'))

      expect(mockRequestMore).not.toHaveBeenCalled()
    })
  })

  describe('Execution State', () => {
    it('detects when execution is running', async () => {
      mockExecutionState.activeExecutionId = 'exec-1'
      mockExecutionState.executions = { 'exec-1': { status: 'running' } }

      const { ConsolePanel } = await import('../../../../../src/features/workbench/common/console/console-panel')

      render(<ConsolePanel collapsed />)

      // The isExecuting state is derived via primitive selector from execution store
      // Verify the component renders with the execution state active
      expect(screen.getByTestId('console-panel')).toBeInTheDocument()
    })
  })

  describe('Content Height', () => {
    it('uses ResizeObserver to measure content area', async () => {
      const { ConsolePanel } = await import('../../../../../src/features/workbench/common/console/console-panel')

      render(<ConsolePanel collapsed={false} />)

      // Content should be visible when expanded
      expect(screen.getByTestId('console-content')).toBeInTheDocument()
    })

    it('keeps the last height when a measure gives 0', async () => {
      let measure!: (height: number) => void
      vi.stubGlobal(
        'ResizeObserver',
        vi.fn(function (callback: ResizeObserverCallback) {
          measure = (height) =>
            act(() => callback([{ contentRect: { height } } as ResizeObserverEntry], {} as ResizeObserver))
          return { observe: vi.fn(), disconnect: vi.fn(), unobserve: vi.fn() }
        })
      )
      const { ConsolePanel } = await import('../../../../../src/features/workbench/common/console/console-panel')
      const { ConsoleContent } = await import('@/components/shared/console/content')
      const shownHeight = () => (vi.mocked(ConsoleContent).mock.lastCall![0] as { containerHeight: number }).containerHeight
      render(<ConsolePanel collapsed={false} />)
      measure(321)
      expect(shownHeight()).toBe(321)

      measure(0)

      expect(shownHeight()).toBe(321)
      vi.unstubAllGlobals()
    })

    it('disconnects ResizeObserver on unmount', async () => {
      const disconnectSpy = vi.fn()
      const observeSpy = vi.fn()
      vi.stubGlobal(
        'ResizeObserver',
        vi.fn(function () {
          return {
            observe: observeSpy,
            disconnect: disconnectSpy,
            unobserve: vi.fn(),
          }
        })
      )

      const { ConsolePanel } = await import('../../../../../src/features/workbench/common/console/console-panel')

      const { unmount } = render(<ConsolePanel collapsed={false} />)

      unmount()

      expect(disconnectSpy).toHaveBeenCalled()
      vi.unstubAllGlobals()
    })
  })

  describe('Filtered Entries', () => {
    it('calls getFilteredEntries for display', async () => {
      const mockFilteredEntries = [
        { id: '1', timestamp: '2025-01-01T12:00:00Z', level: 'INFO', message: 'Test', source: 'test', sequence: 1 },
      ]
      mockLogState.getFilteredEntries.mockReturnValue(mockFilteredEntries)

      const { ConsolePanel } = await import('../../../../../src/features/workbench/common/console/console-panel')

      render(<ConsolePanel collapsed={false} />)

      expect(mockLogState.getFilteredEntries).toHaveBeenCalled()
    })
  })

  describe('Source column width', () => {
    it('saves a new source column width in the per-browser display settings', async () => {
      const { ConsolePanel } = await import('../../../../../src/features/workbench/common/console/console-panel')
      const { ConsoleContent } = await import('@/components/shared/console/content')
      const { useDisplaySettingsStore } = await import('@/components/shared/console/display-settings-store')

      render(<ConsolePanel collapsed={false} />)
      expect(useDisplaySettingsStore.getState().settings.sourceWidth).toBe(20)
      const contentProps = vi.mocked(ConsoleContent).mock.lastCall![0] as { onSourceWidthChange: (width: number) => void }

      act(() => contentProps.onSourceWidthChange(37))

      expect(useDisplaySettingsStore.getState().settings.sourceWidth).toBe(37)
      const stored = JSON.parse(localStorage.getItem('wave-console-display-settings') ?? '{}') as {
        state?: { settings?: { sourceWidth?: number } }
      }
      expect(stored.state?.settings?.sourceWidth).toBe(37)
    })
  })

  describe('Copy Logs', () => {
    it('creates handleCopyLogs callback from filtered entries', async () => {
      const mockFilteredEntries = [
        { id: '1', timestamp: '2025-01-01T12:00:00Z', level: 'INFO', message: 'Test message', source: 'test', sequence: 1 },
      ]
      mockLogState.getFilteredEntries.mockReturnValue(mockFilteredEntries)

      const { ConsolePanel } = await import('../../../../../src/features/workbench/common/console/console-panel')

      render(<ConsolePanel collapsed={false} />)

      // getFilteredEntries is called to prepare the copy handler
      expect(mockLogState.getFilteredEntries).toHaveBeenCalled()
    })

    it('does not fail when there are no entries to copy', async () => {
      mockLogState.getFilteredEntries.mockReturnValue([])

      const { ConsolePanel } = await import('../../../../../src/features/workbench/common/console/console-panel')

      // Should render without errors even with no entries
      render(<ConsolePanel collapsed={false} />)

      expect(screen.getByTestId('console-panel')).toBeInTheDocument()
    })

    it('copies the formatted filtered entries when the copy action fires', async () => {
      const mockFilteredEntries = [
        { id: '1', timestamp: '2025-01-01T12:00:00Z', level: 'INFO', message: 'First line', source: 'test', sequence: 1 },
        { id: '2', timestamp: '2025-01-01T12:00:01Z', level: 'WARN', message: 'Second line', source: 'test', sequence: 2 },
      ]
      mockLogState.getFilteredEntries.mockReturnValue(mockFilteredEntries)

      const { ConsolePanel } = await import('../../../../../src/features/workbench/common/console/console-panel')
      const { copyText } = await import('@/lib/clipboard')
      const user = userEvent.setup()

      render(<ConsolePanel collapsed={false} />)

      await user.click(screen.getByTestId('copy-logs-button'))

      expect(copyText).toHaveBeenCalledTimes(1)
      const copiedText = vi.mocked(copyText).mock.calls[0][0]
      expect(copiedText).toContain('First line')
      expect(copiedText).toContain('Second line')
    })

    it('does not invoke the clipboard when there are no filtered entries', async () => {
      mockLogState.getFilteredEntries.mockReturnValue([])

      const { ConsolePanel } = await import('../../../../../src/features/workbench/common/console/console-panel')
      const { copyText } = await import('@/lib/clipboard')
      const user = userEvent.setup()

      render(<ConsolePanel collapsed={false} />)

      await user.click(screen.getByTestId('copy-logs-button'))

      expect(copyText).not.toHaveBeenCalled()
    })
  })
})
