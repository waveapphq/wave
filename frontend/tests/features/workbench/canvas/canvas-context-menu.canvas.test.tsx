/** The debug entries of the canvas right-click menu (REQ-3.2.1.5). */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const mockWorkflowStore = {
  paste: vi.fn(),
  selectAll: vi.fn(),
  requestFitView: vi.fn(),
  unskipAll: vi.fn(),
  enableAll: vi.fn(),
  clearBreakpoints: vi.fn(),
  clipboard: null as { nodes: unknown[]; edges: unknown[] } | null,
  skippedNodeIds: [] as string[],
  nodes: [] as Array<{ id: string; data: { disabled?: boolean } }>,
  breakpoints: new Set<string>(),
  selectNodesInRect: vi.fn(),
  chainSelect: vi.fn(),
  handleShiftPaneClick: vi.fn(),
}

vi.mock('@/features/workbench/stores/workflow-store', () => ({
  useWorkflowStore: (selector?: (state: typeof mockWorkflowStore) => unknown) =>
    selector ? selector(mockWorkflowStore) : mockWorkflowStore,
}))

vi.mock('@/lib/platform', () => ({
  isMac: vi.fn(() => false),
  getModifierLabel: vi.fn(() => 'Ctrl'),
  getModifierKey: vi.fn(() => 'Control'),
  formatShortcut: vi.fn((key: string) => `Ctrl+${key}`),
}))

vi.mock('@/features/workbench/api/workbench', () => ({
  workbenchApi: {
    updateWorkbenchBreakpoints: vi.fn(async () => ({})),
    updateDebugOptions: vi.fn(async () => ({})),
  },
}))

const mockToastError = vi.fn()
vi.mock('@/components/ui/toast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/ui/toast')>()),
  useToast: () => ({ error: mockToastError }),
}))

import { workbenchApi } from '@/features/workbench/api/workbench'
import { readRuntimeOptions, useCanvasOptionsStore } from '@/features/workbench/stores/canvas-options-store'

describe('CanvasContextMenu - ad-hoc debug entries', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockWorkflowStore.clipboard = null
    mockWorkflowStore.skippedNodeIds = []
    mockWorkflowStore.nodes = []
    mockWorkflowStore.breakpoints = new Set()
    useCanvasOptionsStore.getState().clear()
  })

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------

  describe('Rendering', () => {
    it('renders Clear Breakpoints item', async () => {
      const { CanvasContextMenu } = await import(
        '@/features/workbench/common/canvas/menus/canvas-context-menu'
      )
      render(
        <CanvasContextMenu
          open={true}
          position={{ x: 200, y: 300 }}
          onClose={vi.fn()}
        />
      )

      await waitFor(() => {
        expect(
          screen.getByRole('menuitem', { name: /clear breakpoints/i })
        ).toBeInTheDocument()
      })
    })

    it('renders Pause on Errors toggle item', async () => {
      const { CanvasContextMenu } = await import(
        '@/features/workbench/common/canvas/menus/canvas-context-menu'
      )
      render(
        <CanvasContextMenu
          open={true}
          position={{ x: 200, y: 300 }}
          onClose={vi.fn()}
        />
      )

      await waitFor(() => {
        expect(
          screen.getByRole('menuitemcheckbox', { name: 'Pause on Errors' })
        ).toBeInTheDocument()
      })
    })

    it('renders Pause on First Block toggle item', async () => {
      const { CanvasContextMenu } = await import(
        '@/features/workbench/common/canvas/menus/canvas-context-menu'
      )
      render(
        <CanvasContextMenu
          open={true}
          position={{ x: 200, y: 300 }}
          onClose={vi.fn()}
        />
      )

      await waitFor(() => {
        expect(
          screen.getByRole('menuitemcheckbox', { name: /pause on first block/i })
        ).toBeInTheDocument()
      })
    })
  })

  // -------------------------------------------------------------------------
  // Clear Breakpoints
  // -------------------------------------------------------------------------

  describe('Clear Breakpoints', () => {
    it('is aria-disabled when breakpoints set is empty', async () => {
      mockWorkflowStore.breakpoints = new Set()

      const { CanvasContextMenu } = await import(
        '@/features/workbench/common/canvas/menus/canvas-context-menu'
      )
      render(
        <CanvasContextMenu
          open={true}
          position={{ x: 200, y: 300 }}
          onClose={vi.fn()}
        />
      )

      await waitFor(() => {
        expect(
          screen.getByRole('menuitem', { name: /clear breakpoints/i })
        ).toBeInTheDocument()
      })

      const item = screen.getByRole('menuitem', { name: /clear breakpoints/i })
      expect(item).toHaveAttribute('aria-disabled', 'true')
    })

    it('is enabled when breakpoints set is non-empty', async () => {
      mockWorkflowStore.breakpoints = new Set(['node-a'])

      const { CanvasContextMenu } = await import(
        '@/features/workbench/common/canvas/menus/canvas-context-menu'
      )
      render(
        <CanvasContextMenu
          open={true}
          position={{ x: 200, y: 300 }}
          onClose={vi.fn()}
        />
      )

      await waitFor(() => {
        expect(
          screen.getByRole('menuitem', { name: /clear breakpoints/i })
        ).toBeInTheDocument()
      })

      const item = screen.getByRole('menuitem', { name: /clear breakpoints/i })
      expect(item).not.toHaveAttribute('aria-disabled', 'true')
    })

    it('calls clearBreakpoints when clicked with non-empty set', async () => {
      mockWorkflowStore.breakpoints = new Set(['node-a'])
      const user = userEvent.setup()

      const { CanvasContextMenu } = await import(
        '@/features/workbench/common/canvas/menus/canvas-context-menu'
      )
      render(
        <CanvasContextMenu
          open={true}
          position={{ x: 200, y: 300 }}
          onClose={vi.fn()}
        />
      )

      await waitFor(() => {
        expect(
          screen.getByRole('menuitem', { name: /clear breakpoints/i })
        ).toBeInTheDocument()
      })

      await user.click(screen.getByRole('menuitem', { name: /clear breakpoints/i }))

      expect(mockWorkflowStore.clearBreakpoints).toHaveBeenCalledTimes(1)
    })

    it('does not call clearBreakpoints when set is empty', async () => {
      mockWorkflowStore.breakpoints = new Set()
      const user = userEvent.setup()

      const { CanvasContextMenu } = await import(
        '@/features/workbench/common/canvas/menus/canvas-context-menu'
      )
      render(
        <CanvasContextMenu
          open={true}
          position={{ x: 200, y: 300 }}
          onClose={vi.fn()}
        />
      )

      await waitFor(() => {
        expect(
          screen.getByRole('menuitem', { name: /clear breakpoints/i })
        ).toBeInTheDocument()
      })

      await user.click(screen.getByRole('menuitem', { name: /clear breakpoints/i }))

      expect(mockWorkflowStore.clearBreakpoints).not.toHaveBeenCalled()
    })

    it('also PATCHes empty breakpoints to live session when sessionId provided', async () => {
      mockWorkflowStore.breakpoints = new Set(['node-a'])
      const user = userEvent.setup()

      const { CanvasContextMenu } = await import(
        '@/features/workbench/common/canvas/menus/canvas-context-menu'
      )
      render(
        <CanvasContextMenu
          open={true}
          position={{ x: 200, y: 300 }}
          onClose={vi.fn()}
          sessionId="session-1"
        />
      )

      await waitFor(() => {
        expect(
          screen.getByRole('menuitem', { name: /clear breakpoints/i })
        ).toBeInTheDocument()
      })

      await user.click(screen.getByRole('menuitem', { name: /clear breakpoints/i }))

      await waitFor(() => {
        expect(workbenchApi.updateWorkbenchBreakpoints).toHaveBeenCalledWith('session-1', [])
      })
    })

    it('does not PATCH live session when no sessionId provided', async () => {
      mockWorkflowStore.breakpoints = new Set(['node-a'])
      const user = userEvent.setup()

      const { CanvasContextMenu } = await import(
        '@/features/workbench/common/canvas/menus/canvas-context-menu'
      )
      render(
        <CanvasContextMenu
          open={true}
          position={{ x: 200, y: 300 }}
          onClose={vi.fn()}
        />
      )

      await waitFor(() => {
        expect(
          screen.getByRole('menuitem', { name: /clear breakpoints/i })
        ).toBeInTheDocument()
      })

      await user.click(screen.getByRole('menuitem', { name: /clear breakpoints/i }))

      expect(workbenchApi.updateWorkbenchBreakpoints).not.toHaveBeenCalled()
    })
  })



  // -------------------------------------------------------------------------
  // Live-session PATCH path for toggles
  // -------------------------------------------------------------------------

  describe('The two pause toggles', () => {
    async function openMenu(executionStatus?: 'passed' | 'skipped') {
      const { CanvasContextMenu } = await import('@/features/workbench/common/canvas/menus/canvas-context-menu')
      const onReset = vi.fn()
      const props = { open: true, position: { x: 200, y: 300 }, onClose: vi.fn(), onReset, executionStatus }
      render(<CanvasContextMenu {...props} />)
      return onReset
    }

    it.each([
      ['Pause on Errors', 'pauseOnErrors', 'pauseOnFirstBlock'],
      ['Pause on First Block', 'pauseOnFirstBlock', 'pauseOnErrors'],
    ] as const)('%s mirrors the option of the open canvas and leaves the other', async (name, key, other) => {
      useCanvasOptionsStore.getState().setRuntimeOptions({ [other]: true })
      await openMenu()
      const toggle = screen.getByRole('menuitemcheckbox', { name })
      expect(toggle).toHaveAttribute('aria-checked', 'false')
      await userEvent.click(toggle)
      expect(readRuntimeOptions()).toMatchObject({ [key]: true, [other]: true })
      expect(toggle).toHaveAttribute('aria-checked', 'true')
    })

    it('offers Reset after a skipped run too, as the bar does', async () => {
      const onReset = await openMenu('skipped')
      await userEvent.click(screen.getByRole('menuitem', { name: 'Reset' }))
      expect(onReset).toHaveBeenCalledTimes(1)
    })
  })

  describe('Live-session PATCH for toggles', () => {
    it('PATCHes debug options to live session when sessionId provided and toggle clicked', async () => {
      const user = userEvent.setup()

      const { CanvasContextMenu } = await import(
        '@/features/workbench/common/canvas/menus/canvas-context-menu'
      )
      render(
        <CanvasContextMenu
          open={true}
          position={{ x: 200, y: 300 }}
          onClose={vi.fn()}
          sessionId="session-1"
        />
      )

      await waitFor(() => {
        expect(
          screen.getByRole('menuitemcheckbox', { name: 'Pause on Errors' })
        ).toBeInTheDocument()
      })

      await user.click(screen.getByRole('menuitemcheckbox', { name: 'Pause on Errors' }))

      await waitFor(() => {
        expect(workbenchApi.updateDebugOptions).toHaveBeenCalledWith(
          'session-1',
          expect.objectContaining({ pause_on_errors: true })
        )
      })
    })

    it('PATCHes debug options on Pause on First Block toggle when sessionId provided', async () => {
      const user = userEvent.setup()

      const { CanvasContextMenu } = await import(
        '@/features/workbench/common/canvas/menus/canvas-context-menu'
      )
      render(
        <CanvasContextMenu
          open={true}
          position={{ x: 200, y: 300 }}
          onClose={vi.fn()}
          sessionId="session-2"
        />
      )

      await waitFor(() => {
        expect(
          screen.getByRole('menuitemcheckbox', { name: /pause on first block/i })
        ).toBeInTheDocument()
      })

      await user.click(
        screen.getByRole('menuitemcheckbox', { name: /pause on first block/i })
      )

      await waitFor(() => {
        expect(workbenchApi.updateDebugOptions).toHaveBeenCalledWith(
          'session-2',
          expect.objectContaining({ pause_on_first_block: true })
        )
      })
    })

    it('does not PATCH debug options when no sessionId provided', async () => {
      const user = userEvent.setup()

      const { CanvasContextMenu } = await import(
        '@/features/workbench/common/canvas/menus/canvas-context-menu'
      )
      render(
        <CanvasContextMenu
          open={true}
          position={{ x: 200, y: 300 }}
          onClose={vi.fn()}
        />
      )

      await waitFor(() => {
        expect(
          screen.getByRole('menuitemcheckbox', { name: 'Pause on Errors' })
        ).toBeInTheDocument()
      })

      await user.click(screen.getByRole('menuitemcheckbox', { name: 'Pause on Errors' }))

      expect(workbenchApi.updateDebugOptions).not.toHaveBeenCalled()
    })
  })

  // -------------------------------------------------------------------------
  // A push that never reached the engine
  // -------------------------------------------------------------------------

  describe('Reporting a debug push that failed', () => {
    async function openMenu(sessionId: string) {
      const { CanvasContextMenu } = await import(
        '@/features/workbench/common/canvas/menus/canvas-context-menu'
      )
      render(
        <CanvasContextMenu
          open={true}
          position={{ x: 200, y: 300 }}
          onClose={vi.fn()}
          sessionId={sessionId}
        />
      )
    }

    it('says the run still stops at breakpoints the canvas no longer shows', async () => {
      mockWorkflowStore.breakpoints = new Set(['node-a'])
      vi.mocked(workbenchApi.updateWorkbenchBreakpoints).mockRejectedValueOnce(
        new Error('Session is gone')
      )
      const user = userEvent.setup()
      await openMenu('session-1')

      await user.click(screen.getByRole('menuitem', { name: /clear breakpoints/i }))

      await waitFor(() => {
        expect(mockToastError).toHaveBeenCalledWith(
          'The run still stops at the breakpoints you cleared: Session is gone',
          'Clear Breakpoints Failed'
        )
      })
      expect(mockWorkflowStore.clearBreakpoints).toHaveBeenCalledTimes(1)
    })

    it('says the run keeps the previous setting when Pause on Errors does not reach the engine', async () => {
      vi.mocked(workbenchApi.updateDebugOptions).mockRejectedValueOnce(new Error('Bad Gateway'))
      const user = userEvent.setup()
      await openMenu('session-1')

      await user.click(screen.getByRole('menuitemcheckbox', { name: 'Pause on Errors' }))

      await waitFor(() => {
        expect(mockToastError).toHaveBeenCalledWith(
          'The run keeps the previous setting: Bad Gateway',
          'Pause on Errors Not Applied'
        )
      })
    })

    it('says the run keeps the previous setting when Pause on First Block does not reach the engine', async () => {
      vi.mocked(workbenchApi.updateDebugOptions).mockRejectedValueOnce(new Error('Bad Gateway'))
      const user = userEvent.setup()
      await openMenu('session-2')

      await user.click(screen.getByRole('menuitemcheckbox', { name: /pause on first block/i }))

      await waitFor(() => {
        expect(mockToastError).toHaveBeenCalledWith(
          'The run keeps the previous setting: Bad Gateway',
          'Pause on First Block Not Applied'
        )
      })
    })

    it('says nothing when the push lands', async () => {
      const user = userEvent.setup()
      await openMenu('session-1')

      await user.click(screen.getByRole('menuitemcheckbox', { name: 'Pause on Errors' }))

      await waitFor(() => {
        expect(workbenchApi.updateDebugOptions).toHaveBeenCalled()
      })
      expect(mockToastError).not.toHaveBeenCalled()
    })
  })
})
