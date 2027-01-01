/**
 * Canvas Action Bar Tests
 *
 * Tests for the canvas action bar component that provides workflow controls.
 */

import { describe, it, expect, vi } from 'vitest'
import { render as renderInPage, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router-dom'

// The Environment pickers link to Settings, Environments, so the bar renders inside a router.
function render(ui: ReactElement) {
  return renderInPage(ui, { wrapper: MemoryRouter })
}
import userEvent from '@testing-library/user-event'
import { CanvasActionBar } from '@/features/workbench/common/canvas/canvas-action-bar/index'
import {
  environmentRow,
  environmentSearch,
  environmentWindow,
  filledRows,
  queryEnvironmentWindow,
  shownLines,
} from '../../../../utils/environment-window'

// The read-only chrome renders via the store-gated DrilledSharedChrome;
// simulate "drilled into a Shared instance" so the chrome variant renders.
// Canvas nodes report a failed Function-body read through the toast; these
// specs render nodes without the app shell that provides one.
// A Run window asks whether another run goes.
vi.mock('@/features/executions/api/executions', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchRunInProgress: vi.fn(async () => false),
}))

vi.mock('@/components/ui/toast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/ui/toast')>()
  const { use } = await import('react')
  const fallback = { error: vi.fn() }
  return { ...actual, useToast: () => use(actual.ToastContext) ?? fallback }
})

vi.mock('@/features/workbench/common/canvas/use-readonly-canvas', async (importOriginal) => {
  const actual = await importOriginal<
    typeof import('@/features/workbench/common/canvas/use-readonly-canvas')
  >()
  return {
    ...actual,
    useDrilledSharedInfo: () => ({ nodeId: 'fn-1', editMode: false }),
  }
})

// Valid UUIDs for test environments
const TEST_ENV_IDS = {
  development: 'a1b2c3d4-e5f6-4a5b-8c7d-9e0f1a2b3c4d',
  staging: 'b2c3d4e5-f6a7-4b5c-9d8e-0f1a2b3c4d5e',
  production: 'c3d4e5f6-a7b8-4c5d-0e9f-1a2b3c4d5e6f',
}

// Test environments - used for tests that require environment selection
const TEST_ENVIRONMENTS = [
  { id: TEST_ENV_IDS.development, name: 'Development' },
  { id: TEST_ENV_IDS.staging, name: 'Staging' },
  { id: TEST_ENV_IDS.production, name: 'Production' },
]

const TEST_ENV_NAMES = TEST_ENVIRONMENTS.map((env) => env.name)

describe('CanvasActionBar', () => {
  describe('Left group controls (always visible)', () => {
    it('renders close, save, undo, redo buttons by default', () => {
      render(<CanvasActionBar />)

      expect(screen.getByTestId('toolbar-close-button')).toBeInTheDocument()
      expect(screen.getByTestId('toolbar-save-button')).toBeInTheDocument()
      expect(screen.getByTestId('toolbar-undo-button')).toBeInTheDocument()
      expect(screen.getByTestId('toolbar-redo-button')).toBeInTheDocument()
    })

    it('hides close button when showCloseButton is false', () => {
      render(<CanvasActionBar showCloseButton={false} />)

      expect(screen.queryByTestId('toolbar-close-button')).not.toBeInTheDocument()
      expect(screen.getByTestId('toolbar-save-button')).toBeInTheDocument()
      expect(screen.getByTestId('toolbar-undo-button')).toBeInTheDocument()
      expect(screen.getByTestId('toolbar-redo-button')).toBeInTheDocument()
    })

    it('hides the Test-only Save/Edit in the library Function View but keeps Close enabled', () => {
      // showTestControls=false: the read-only Function View has no parent Test,
      // so Save/Edit must not render. Close stays (it closes the workflow back to
      // a draft) and is enabled even when not dirty; Undo/Redo remain.
      render(<CanvasActionBar showTestControls={false} />)

      expect(screen.queryByTestId('toolbar-save-button')).not.toBeInTheDocument()
      expect(screen.queryByTestId('toolbar-edit-button')).not.toBeInTheDocument()
      const close = screen.getByTestId('toolbar-close-button')
      expect(close).toBeInTheDocument()
      expect(close).not.toBeDisabled()
      expect(screen.getByTestId('toolbar-undo-button')).toBeInTheDocument()
      expect(screen.getByTestId('toolbar-redo-button')).toBeInTheDocument()
    })

    it('calls onClose when close button clicked (dirty state)', async () => {
      const user = userEvent.setup()
      const onClose = vi.fn()
      render(<CanvasActionBar isDirty={true} onClose={onClose} />)

      await user.click(screen.getByTestId('toolbar-close-button'))
      expect(onClose).toHaveBeenCalledOnce()
    })

    it('disables close button when not dirty', () => {
      render(<CanvasActionBar isDirty={false} />)
      expect(screen.getByTestId('toolbar-close-button')).toBeDisabled()
    })

    it('enables close button when dirty', () => {
      render(<CanvasActionBar isDirty={true} />)
      expect(screen.getByTestId('toolbar-close-button')).not.toBeDisabled()
    })

    it('disables close button during execution', () => {
      render(<CanvasActionBar status="running" isDirty={true} />)
      expect(screen.getByTestId('toolbar-close-button')).toBeDisabled()
    })

    it('calls onSave when save button clicked (dirty state)', async () => {
      const user = userEvent.setup()
      const onSave = vi.fn()
      render(<CanvasActionBar isDirty={true} onSave={onSave} />)

      await user.click(screen.getByTestId('toolbar-save-button'))
      expect(onSave).toHaveBeenCalledOnce()
    })

    it('disables save when not dirty', () => {
      render(<CanvasActionBar isDirty={false} />)
      expect(screen.getByTestId('toolbar-save-button')).toBeDisabled()
    })

    it('renders edit button', () => {
      render(<CanvasActionBar />)
      expect(screen.getByTestId('toolbar-edit-button')).toBeInTheDocument()
    })

    it('calls onEdit when edit button clicked (isEditingTest)', async () => {
      const user = userEvent.setup()
      const onEdit = vi.fn()
      render(<CanvasActionBar isEditingTest={true} onEdit={onEdit} />)

      await user.click(screen.getByTestId('toolbar-edit-button'))
      expect(onEdit).toHaveBeenCalledOnce()
    })

    it('disables edit button when not editing test (draft mode)', () => {
      render(<CanvasActionBar isEditingTest={false} />)
      expect(screen.getByTestId('toolbar-edit-button')).toBeDisabled()
    })

    it('enables edit button when editing test', () => {
      render(<CanvasActionBar isEditingTest={true} />)
      expect(screen.getByTestId('toolbar-edit-button')).not.toBeDisabled()
    })

    it('disables edit button during execution', () => {
      render(<CanvasActionBar status="running" isEditingTest={true} />)
      expect(screen.getByTestId('toolbar-edit-button')).toBeDisabled()
    })

    it('calls onUndo when undo button clicked (canUndo)', async () => {
      const user = userEvent.setup()
      const onUndo = vi.fn()
      render(<CanvasActionBar canUndo={true} onUndo={onUndo} />)

      await user.click(screen.getByTestId('toolbar-undo-button'))
      expect(onUndo).toHaveBeenCalledOnce()
    })

    it('calls onRedo when redo button clicked (canRedo)', async () => {
      const user = userEvent.setup()
      const onRedo = vi.fn()
      render(<CanvasActionBar canRedo={true} onRedo={onRedo} />)

      await user.click(screen.getByTestId('toolbar-redo-button'))
      expect(onRedo).toHaveBeenCalledOnce()
    })

    it('follows the execution-aware canUndo/canRedo guards while running', () => {
      // The store guards (canUndo/canRedo) are execution-aware; the toolbar
      // has no local isExecuting OR so keyboard and buttons cannot diverge.
      render(<CanvasActionBar status="running" canUndo={false} canRedo={false} />)

      expect(screen.getByTestId('toolbar-undo-button')).toBeDisabled()
      expect(screen.getByTestId('toolbar-redo-button')).toBeDisabled()
    })
  })

  describe('Idle state controls', () => {
    it('renders environment selector and run/debug buttons', () => {
      render(<CanvasActionBar status="idle" />)

      expect(screen.getByTestId('environment-selector')).toBeInTheDocument()
      expect(screen.getByTestId('debug-options-gear')).toBeInTheDocument()
      expect(screen.getByTestId('debug-button')).toBeInTheDocument()
      expect(screen.getByTestId('run-button')).toBeInTheDocument()
    })

    it('opens the Environment window from the toolbar button: no footer, focus in the search box', async () => {
      const user = userEvent.setup()
      render(<CanvasActionBar status="idle" availableEnvironments={TEST_ENVIRONMENTS} />)

      await user.click(screen.getByTestId('environment-selector'))

      const dialog = screen.getByRole('dialog', { name: 'Select Environment' })
      expect(dialog).toBe(environmentWindow())
      expect(environmentSearch()).toHaveFocus()
      expect(screen.queryByTestId('run-dialog-run')).not.toBeInTheDocument()
      for (const name of ['Cancel', 'Select', 'Run', 'Debug']) {
        expect(within(dialog).queryByRole('button', { name })).not.toBeInTheDocument()
      }
      expect(within(dialog).queryByRole('checkbox')).not.toBeInTheDocument()
    })

    it('has no chevron on the toolbar button', () => {
      render(<CanvasActionBar status="idle" availableEnvironments={TEST_ENVIRONMENTS} />)
      expect(screen.getByRole('button', { name: 'Select Environment' })).toBe(
        screen.getByTestId('environment-selector'),
      )

      expect(screen.getByTestId('environment-selector').querySelector('svg')).toBeNull()
    })

    it('a click on a row picks it and closes the window; nothing starts', async () => {
      const user = userEvent.setup()
      const onEnvironmentChange = vi.fn()
      const onRun = vi.fn()
      const onDebug = vi.fn()
      render(
        <CanvasActionBar
          status="idle"
          selectedEnvironment={TEST_ENV_IDS.staging}
          availableEnvironments={TEST_ENVIRONMENTS}
          onEnvironmentChange={onEnvironmentChange}
          onRun={onRun}
          onDebug={onDebug}
        />,
      )
      await user.click(screen.getByTestId('environment-selector'))
      expect(shownLines(TEST_ENV_NAMES)).toEqual(['Staging', 'Development', 'Production', 'Manage Environments'])

      await user.click(environmentRow('Development'))

      expect(onEnvironmentChange).toHaveBeenCalledExactlyOnceWith(TEST_ENV_IDS.development)
      expect(queryEnvironmentWindow()).not.toBeInTheDocument()
      expect(screen.getByTestId('environment-selector')).toHaveFocus()
      expect(onRun).not.toHaveBeenCalled()
      expect(onDebug).not.toHaveBeenCalled()
    })

    it('Enter in the search box picks the only match and closes the window', async () => {
      const user = userEvent.setup()
      const onEnvironmentChange = vi.fn()
      render(
        <CanvasActionBar
          status="idle"
          availableEnvironments={TEST_ENVIRONMENTS}
          onEnvironmentChange={onEnvironmentChange}
        />,
      )
      await user.click(screen.getByTestId('environment-selector'))
      await user.type(environmentSearch(), 'prod')
      expect(shownLines(TEST_ENV_NAMES)).toEqual(['Production', 'Manage Environments'])

      await user.keyboard('{Enter}')

      expect(onEnvironmentChange).toHaveBeenCalledExactlyOnceWith(TEST_ENV_IDS.production)
      expect(queryEnvironmentWindow()).not.toBeInTheDocument()
    })

    it.each(['Escape', 'the X', 'a click outside'])(
      'closing the window of the toolbar button with %s changes nothing and gives focus back',
      async (way) => {
        const user = userEvent.setup()
        const onEnvironmentChange = vi.fn()
        render(
          <CanvasActionBar
            status="idle"
            selectedEnvironment={TEST_ENV_IDS.staging}
            availableEnvironments={TEST_ENVIRONMENTS}
            onEnvironmentChange={onEnvironmentChange}
          />,
        )
        await user.click(screen.getByTestId('environment-selector'))
        expect(environmentWindow()).toBeInTheDocument()

        if (way === 'Escape') await user.keyboard('{Escape}')
        else if (way === 'the X') await user.click(within(environmentWindow()).getByRole('button', { name: 'Close' }))
        else await user.click(screen.getByTestId('dialog-overlay'))

        await waitFor(() => expect(queryEnvironmentWindow()).not.toBeInTheDocument())
        await waitFor(() => expect(screen.getByTestId('environment-selector')).toHaveFocus())
        expect(onEnvironmentChange).not.toHaveBeenCalled()
        expect(screen.getByTestId('environment-selector')).toHaveTextContent('Staging')
      },
    )

    it('shows recent environments when available', async () => {
      const user = userEvent.setup()
      render(
        <CanvasActionBar
          status="idle"
          availableEnvironments={TEST_ENVIRONMENTS}
          recentEnvironments={[{ id: TEST_ENV_IDS.staging, name: 'Staging' }]}
        />,
      )

      await user.click(screen.getByTestId('environment-selector'))

      expect(shownLines(TEST_ENV_NAMES)).toEqual([
        'Recent',
        'Staging',
        'Others',
        'Development',
        'Production',
        'Manage Environments',
      ])
    })

    it('calls onDebug with "current" when debug button clicked', async () => {
      const user = userEvent.setup()
      const onDebug = vi.fn()
      render(<CanvasActionBar status="idle" selectedEnvironment="dev" onDebug={onDebug} />)

      await user.click(screen.getByTestId('debug-button'))
      expect(onDebug).toHaveBeenCalledWith('current')
    })

    it('calls onDebug with "all" from dropdown', async () => {
      const user = userEvent.setup()
      const onDebug = vi.fn()
      render(<CanvasActionBar status="idle" selectedEnvironment="dev" onDebug={onDebug} />)

      await user.click(screen.getByTestId('debug-button-dropdown'))
      await waitFor(() => {
        expect(screen.getByTestId('debug-all-option')).toBeInTheDocument()
      })
      await user.click(screen.getByTestId('debug-all-option'))

      expect(onDebug).toHaveBeenCalledWith('all')
    })

    it('calls onRun with "current" when run button clicked', async () => {
      const user = userEvent.setup()
      const onRun = vi.fn()
      render(<CanvasActionBar status="idle" selectedEnvironment="dev" onRun={onRun} />)

      await user.click(screen.getByTestId('run-button'))
      expect(onRun).toHaveBeenCalledWith('current')
    })

    it('calls onRun with "all" from dropdown', async () => {
      const user = userEvent.setup()
      const onRun = vi.fn()
      render(<CanvasActionBar status="idle" selectedEnvironment="dev" onRun={onRun} />)

      await user.click(screen.getByTestId('run-button-dropdown'))
      await waitFor(() => {
        expect(screen.getByTestId('run-all-option')).toBeInTheDocument()
      })
      await user.click(screen.getByTestId('run-all-option'))

      expect(onRun).toHaveBeenCalledWith('all')
    })

    it('displays selected environment name', () => {
      render(
        <CanvasActionBar
          status="idle"
          selectedEnvironment={TEST_ENV_IDS.production}
          availableEnvironments={[
            { id: TEST_ENV_IDS.development, name: 'Development' },
            { id: TEST_ENV_IDS.production, name: 'Production' },
          ]}
        />
      )

      expect(screen.getByTestId('environment-selector')).toHaveTextContent('Production')
    })

    it('opens env selection dialog when run clicked without environment', async () => {
      const user = userEvent.setup()
      render(<CanvasActionBar status="idle" selectedEnvironment={null} availableEnvironments={TEST_ENVIRONMENTS} />)

      // Main buttons are enabled so users can click them to open env dialog
      expect(screen.getByTestId('run-button')).not.toBeDisabled()
      expect(screen.getByTestId('debug-button')).not.toBeDisabled()

      // Dropdown buttons are still disabled until env is selected
      expect(screen.getByTestId('run-button-dropdown')).toBeDisabled()
      expect(screen.getByTestId('debug-button-dropdown')).toBeDisabled()

      // Clicking run button opens env selection dialog
      await user.click(screen.getByTestId('run-button'))
      await waitFor(() => {
        expect(screen.getByTestId('run-dialog-content')).toBeInTheDocument()
      })
      expect(screen.getByRole('dialog', { name: 'Run Test' })).toBe(environmentWindow())
      expect(screen.getByTestId('run-dialog-run')).toHaveTextContent(/^Run$/)
    })

    it('opens env selection dialog when debug clicked without environment', async () => {
      const user = userEvent.setup()
      render(<CanvasActionBar status="idle" selectedEnvironment={null} availableEnvironments={TEST_ENVIRONMENTS} />)

      await user.click(screen.getByTestId('debug-button'))
      await waitFor(() => {
        expect(screen.getByTestId('run-dialog-content')).toBeInTheDocument()
      })
      expect(screen.getByRole('dialog', { name: 'Debug Test' })).toBe(environmentWindow())
      expect(screen.getByTestId('run-dialog-run')).toHaveTextContent(/^Debug$/)
    })

    it('runs test after selecting env in dialog and clicking confirm', async () => {
      const user = userEvent.setup()
      const onRun = vi.fn()
      const onEnvironmentChange = vi.fn()
      render(
        <CanvasActionBar
          status="idle"
          selectedEnvironment={null}
          availableEnvironments={TEST_ENVIRONMENTS}
          onRun={onRun}
          onEnvironmentChange={onEnvironmentChange}
        />
      )

      // Open dialog
      await user.click(screen.getByTestId('run-button'))
      await waitFor(() => {
        expect(screen.getByTestId('run-dialog-content')).toBeInTheDocument()
      })

      // Confirm button should be disabled initially
      expect(screen.getByTestId('run-dialog-run')).toBeDisabled()

      // Select an environment
      await user.click(environmentRow('Development'))

      // A click only picks here: nothing starts and nothing is chosen yet
      expect(screen.getByTestId('run-dialog-content')).toBeInTheDocument()
      expect(onEnvironmentChange).not.toHaveBeenCalled()
      expect(onRun).not.toHaveBeenCalled()

      // Confirm button should now be enabled
      expect(screen.getByTestId('run-dialog-run')).not.toBeDisabled()

      // Click confirm
      await user.click(screen.getByTestId('run-dialog-run'))

      // Environment should be set and run should be called with the environment override
      expect(onEnvironmentChange).toHaveBeenCalledWith(TEST_ENV_IDS.development)
      expect(onRun).toHaveBeenCalledWith('current', TEST_ENV_IDS.development)
    })

    it('cancels env dialog without running and without choosing', async () => {
      const user = userEvent.setup()
      const onRun = vi.fn()
      const onEnvironmentChange = vi.fn()
      render(
        <CanvasActionBar
          status="idle"
          selectedEnvironment={null}
          availableEnvironments={TEST_ENVIRONMENTS}
          onRun={onRun}
          onEnvironmentChange={onEnvironmentChange}
        />
      )

      // Open, pick a row, then cancel
      await user.click(screen.getByTestId('run-button'))
      await user.click(environmentRow('Staging'))
      expect(filledRows()).toEqual(['Staging'])
      await user.click(screen.getByTestId('run-dialog-cancel'))

      await waitFor(() => expect(queryEnvironmentWindow()).not.toBeInTheDocument())
      expect(onRun).not.toHaveBeenCalled()
      expect(onEnvironmentChange).not.toHaveBeenCalled()
      expect(screen.getByTestId('run-button')).toHaveFocus()

      // The next opening starts with no row picked again
      await user.click(screen.getByTestId('run-button'))
      expect(filledRows()).toEqual([])
      expect(screen.getByTestId('run-dialog-run')).toBeDisabled()
    })

    it('debugs test after selecting env in dialog and clicking confirm', async () => {
      const user = userEvent.setup()
      const onDebug = vi.fn()
      const onEnvironmentChange = vi.fn()
      render(
        <CanvasActionBar
          status="idle"
          selectedEnvironment={null}
          availableEnvironments={TEST_ENVIRONMENTS}
          onDebug={onDebug}
          onEnvironmentChange={onEnvironmentChange}
        />
      )

      // Open dialog via debug button
      await user.click(screen.getByTestId('debug-button'))
      await waitFor(() => {
        expect(screen.getByTestId('run-dialog-content')).toBeInTheDocument()
      })
      expect(screen.getByRole('dialog', { name: 'Debug Test' })).toBe(environmentWindow())
      expect(screen.getByTestId('run-dialog-run')).toHaveTextContent(/^Debug$/)

      // Select an environment
      await user.click(environmentRow('Staging'))

      // Click confirm
      await user.click(screen.getByTestId('run-dialog-run'))

      // Environment should be set and debug should be called with the environment override
      expect(onEnvironmentChange).toHaveBeenCalledWith(TEST_ENV_IDS.staging)
      expect(onDebug).toHaveBeenCalledWith('current', TEST_ENV_IDS.staging)
    })

    it('clears search text in env dialog when clear button clicked', async () => {
      const user = userEvent.setup()
      render(
        <CanvasActionBar
          status="idle"
          selectedEnvironment={null}
          availableEnvironments={TEST_ENVIRONMENTS}
        />
      )

      // Open dialog
      await user.click(screen.getByTestId('run-button'))
      await waitFor(() => {
        expect(screen.getByTestId('run-dialog-content')).toBeInTheDocument()
      })

      // Type in search
      const searchInput = environmentSearch()
      await user.type(searchInput, 'Dev')
      expect(searchInput).toHaveValue('Dev')

      // Clear button should now be visible - click it
      const clearButton = screen.getByRole('button', { name: 'Clear search' })
      await user.click(clearButton)

      // Search should be cleared
      expect(searchInput).toHaveValue('')
    })

    it('enables run and debug buttons when environment is selected', () => {
      render(<CanvasActionBar status="idle" selectedEnvironment={TEST_ENV_IDS.development} />)

      expect(screen.getByTestId('run-button')).not.toBeDisabled()
      expect(screen.getByTestId('run-button-dropdown')).not.toBeDisabled()
      expect(screen.getByTestId('debug-button')).not.toBeDisabled()
      expect(screen.getByTestId('debug-button-dropdown')).not.toBeDisabled()
    })
  })

  describe('Terminal state controls (stopped/passed/failed)', () => {
    it('renders idle controls when status is stopped', () => {
      render(<CanvasActionBar status="stopped" />)

      // Should show all idle controls
      expect(screen.getByTestId('environment-selector')).toBeInTheDocument()
      expect(screen.getByTestId('debug-options-gear')).toBeInTheDocument()
      expect(screen.getByTestId('debug-button')).toBeInTheDocument()
      expect(screen.getByTestId('run-button')).toBeInTheDocument()

      // Should NOT show running controls
      expect(screen.queryByTestId('action-pause-button')).not.toBeInTheDocument()
      expect(screen.queryByTestId('action-stop-button')).not.toBeInTheDocument()
    })

    it('renders idle controls when status is passed', () => {
      render(<CanvasActionBar status="passed" />)

      expect(screen.getByTestId('environment-selector')).toBeInTheDocument()
      expect(screen.getByTestId('debug-options-gear')).toBeInTheDocument()
      expect(screen.getByTestId('debug-button')).toBeInTheDocument()
      expect(screen.getByTestId('run-button')).toBeInTheDocument()
    })

    it('renders idle controls when status is failed', () => {
      render(<CanvasActionBar status="failed" />)

      expect(screen.getByTestId('environment-selector')).toBeInTheDocument()
      expect(screen.getByTestId('debug-options-gear')).toBeInTheDocument()
      expect(screen.getByTestId('debug-button')).toBeInTheDocument()
      expect(screen.getByTestId('run-button')).toBeInTheDocument()
    })

    it('allows running test again after terminal state', async () => {
      const user = userEvent.setup()
      const onRun = vi.fn()
      render(<CanvasActionBar status="stopped" selectedEnvironment="dev" onRun={onRun} />)

      await user.click(screen.getByTestId('run-button'))
      expect(onRun).toHaveBeenCalledWith('current')
    })
  })

  describe('Running state controls', () => {
    it('renders stop and focus current buttons (pause hidden)', () => {
      render(<CanvasActionBar status="running" />)

      expect(screen.queryByTestId('action-pause-button')).not.toBeInTheDocument()
      expect(screen.getByTestId('action-stop-button')).toBeInTheDocument()
      expect(screen.getByTestId('action-focus-current-button')).toBeInTheDocument()
    })

    it('calls onStop with immediate when primary stop button clicked', async () => {
      const user = userEvent.setup()
      const onStop = vi.fn()
      render(<CanvasActionBar status="running" onStop={onStop} />)

      await user.click(screen.getByTestId('action-stop-button'))
      expect(onStop).toHaveBeenCalledExactlyOnceWith('immediate')
    })

    it('dropdown exposes Immediate Stop and Stop with Finalization options', async () => {
      const user = userEvent.setup()
      const onStop = vi.fn()
      render(<CanvasActionBar status="running" onStop={onStop} />)

      await user.click(screen.getByTestId('action-stop-button-dropdown'))

      await user.click(screen.getByTestId('action-stop-immediate-option'))
      expect(onStop).toHaveBeenLastCalledWith('immediate')

      await user.click(screen.getByTestId('action-stop-button-dropdown'))
      await user.click(screen.getByTestId('action-stop-finalize-option'))
      expect(onStop).toHaveBeenLastCalledWith('finalize')

      expect(onStop).toHaveBeenCalledTimes(2)
    })

    it('calls onFocusCurrent when focus current button clicked', async () => {
      const user = userEvent.setup()
      const onFocusCurrent = vi.fn()
      render(<CanvasActionBar status="running" onFocusCurrent={onFocusCurrent} />)

      await user.click(screen.getByTestId('action-focus-current-button'))
      expect(onFocusCurrent).toHaveBeenCalledOnce()
    })

    it('does not render idle controls in running state', () => {
      render(<CanvasActionBar status="running" />)

      expect(screen.queryByTestId('environment-selector')).not.toBeInTheDocument()
      expect(screen.queryByTestId('run-button')).not.toBeInTheDocument()
    })
  })

  describe('Paused state controls', () => {
    it('renders step, continue, stop, focus current buttons', () => {
      render(<CanvasActionBar status="paused" />)

      expect(screen.getByTestId('action-step-over-button')).toBeInTheDocument()
      expect(screen.getByTestId('action-step-into-button')).toBeInTheDocument()
      expect(screen.getByTestId('action-continue-button')).toBeInTheDocument()
      expect(screen.getByTestId('action-stop-button')).toBeInTheDocument()
      expect(screen.getByTestId('action-focus-current-button')).toBeInTheDocument()
    })

    it('Step Over is enabled while paused and dispatches onStepOver', async () => {
      const user = userEvent.setup()
      const onStepOver = vi.fn()
      render(<CanvasActionBar status="paused" onStepOver={onStepOver} />)

      const button = screen.getByTestId('action-step-over-button')
      expect(button).not.toBeDisabled()
      await user.click(button)
      expect(onStepOver).toHaveBeenCalledOnce()
    })

    it('Step Into is enabled while paused and dispatches onStepInto', async () => {
      const user = userEvent.setup()
      const onStepInto = vi.fn()
      render(<CanvasActionBar status="paused" onStepInto={onStepInto} />)

      const button = screen.getByTestId('action-step-into-button')
      expect(button).not.toBeDisabled()
      await user.click(button)
      expect(onStepInto).toHaveBeenCalledOnce()
    })

    it('calls onContinue when continue button clicked', async () => {
      const user = userEvent.setup()
      const onContinue = vi.fn()
      render(<CanvasActionBar status="paused" onContinue={onContinue} />)

      await user.click(screen.getByTestId('action-continue-button'))
      expect(onContinue).toHaveBeenCalledOnce()
    })

    it('calls onStop with immediate when stop button clicked in paused state', async () => {
      const user = userEvent.setup()
      const onStop = vi.fn()
      render(<CanvasActionBar status="paused" onStop={onStop} />)

      await user.click(screen.getByTestId('action-stop-button'))
      expect(onStop).toHaveBeenCalledExactlyOnceWith('immediate')
    })

    it('calls onFocusCurrent when focus current button clicked in paused state', async () => {
      const user = userEvent.setup()
      const onFocusCurrent = vi.fn()
      render(<CanvasActionBar status="paused" onFocusCurrent={onFocusCurrent} />)

      await user.click(screen.getByTestId('action-focus-current-button'))
      expect(onFocusCurrent).toHaveBeenCalledOnce()
    })
  })

  describe('Environment selector edge cases', () => {
    it('shows "Select Environment" when no environment selected', () => {
      render(<CanvasActionBar status="idle" selectedEnvironment={null} />)

      expect(screen.getByTestId('environment-selector')).toHaveTextContent('Select Environment')
    })

    it('shows environment id when name not found', () => {
      render(
        <CanvasActionBar
          status="idle"
          selectedEnvironment="unknown-env"
          availableEnvironments={[]}
        />
      )

      expect(screen.getByTestId('environment-selector')).toHaveTextContent('unknown-env')
    })

    it('shows no environments found when search has no matches', async () => {
      const user = userEvent.setup()
      render(<CanvasActionBar status="idle" availableEnvironments={TEST_ENVIRONMENTS} />)

      await user.click(screen.getByTestId('environment-selector'))
      await user.type(environmentSearch(), 'nonexistent')

      expect(screen.getByText('No environments found')).toBeInTheDocument()
    })

    it('selects recent environment', async () => {
      const user = userEvent.setup()
      const onEnvironmentChange = vi.fn()

      render(
        <CanvasActionBar
          status="idle"
          availableEnvironments={TEST_ENVIRONMENTS}
          recentEnvironments={[{ id: TEST_ENV_IDS.staging, name: 'Staging' }]}
          onEnvironmentChange={onEnvironmentChange}
        />
      )

      await user.click(screen.getByTestId('environment-selector'))
      await user.click(environmentRow('Staging'))

      expect(onEnvironmentChange).toHaveBeenCalledWith(TEST_ENV_IDS.staging)
    })

    it('shows the selected environment once, on top with its check mark, also when it is recent', async () => {
      const user = userEvent.setup()
      render(
        <CanvasActionBar
          status="idle"
          selectedEnvironment={TEST_ENV_IDS.staging}
          availableEnvironments={TEST_ENVIRONMENTS}
          recentEnvironments={[
            { id: TEST_ENV_IDS.production, name: 'Production' },
            { id: TEST_ENV_IDS.staging, name: 'Staging' },
          ]}
        />
      )

      await user.click(screen.getByTestId('environment-selector'))

      expect(filledRows()).toEqual(['Staging'])
      expect(environmentRow('Staging').querySelector('svg')).toBeInTheDocument()
      expect(shownLines(TEST_ENV_NAMES)).toEqual([
        'Staging',
        'Recent',
        'Production',
        'Others',
        'Development',
        'Manage Environments',
      ])
    })
  })

  describe('Debug dropdown options', () => {
    it('calls onDebug with "current" from dropdown', async () => {
      const user = userEvent.setup()
      const onDebug = vi.fn()
      render(<CanvasActionBar status="idle" selectedEnvironment="dev" onDebug={onDebug} />)

      await user.click(screen.getByTestId('debug-button-dropdown'))
      await waitFor(() => {
        expect(screen.getByTestId('debug-current-option')).toBeInTheDocument()
      })
      await user.click(screen.getByTestId('debug-current-option'))

      expect(onDebug).toHaveBeenCalledWith('current')
    })
  })

  describe('Run dropdown options', () => {
    it('calls onRun with "current" from dropdown', async () => {
      const user = userEvent.setup()
      const onRun = vi.fn()
      render(<CanvasActionBar status="idle" selectedEnvironment="dev" onRun={onRun} />)

      await user.click(screen.getByTestId('run-button-dropdown'))
      await waitFor(() => {
        expect(screen.getByTestId('run-current-option')).toBeInTheDocument()
      })
      await user.click(screen.getByTestId('run-current-option'))

      expect(onRun).toHaveBeenCalledWith('current')
    })
  })

  describe('Optional callback undefined branches', () => {
    it('handles env dialog confirm when onRun is not provided (run action)', async () => {
      const user = userEvent.setup()
      const onEnvironmentChange = vi.fn()
      render(
        <CanvasActionBar
          status="idle"
          selectedEnvironment={null}
          availableEnvironments={TEST_ENVIRONMENTS}
          onEnvironmentChange={onEnvironmentChange}
          // No onRun provided - testing undefined branch
        />
      )

      // Open dialog via run button
      await user.click(screen.getByTestId('run-button'))
      await waitFor(() => {
        expect(screen.getByTestId('run-dialog-content')).toBeInTheDocument()
      })

      // Select an environment
      await user.click(environmentRow('Development'))

      // Click confirm - should not throw even without onRun
      await user.click(screen.getByTestId('run-dialog-run'))

      // Environment change should still be called
      expect(onEnvironmentChange).toHaveBeenCalledWith(TEST_ENV_IDS.development)
    })

    it('handles env dialog confirm when onDebug is not provided (debug action)', async () => {
      const user = userEvent.setup()
      const onEnvironmentChange = vi.fn()
      render(
        <CanvasActionBar
          status="idle"
          selectedEnvironment={null}
          availableEnvironments={TEST_ENVIRONMENTS}
          onEnvironmentChange={onEnvironmentChange}
          // No onDebug provided - testing undefined branch
        />
      )

      // Open dialog via debug button
      await user.click(screen.getByTestId('debug-button'))
      await waitFor(() => {
        expect(screen.getByTestId('run-dialog-content')).toBeInTheDocument()
      })

      // Select an environment
      await user.click(environmentRow('Staging'))

      // Click confirm - should not throw even without onDebug
      await user.click(screen.getByTestId('run-dialog-run'))

      // Environment change should still be called
      expect(onEnvironmentChange).toHaveBeenCalledWith(TEST_ENV_IDS.staging)
    })

    it('handles env dialog confirm when onEnvironmentChange is not provided', async () => {
      const user = userEvent.setup()
      const onRun = vi.fn()
      render(
        <CanvasActionBar
          status="idle"
          selectedEnvironment={null}
          availableEnvironments={TEST_ENVIRONMENTS}
          onRun={onRun}
          // No onEnvironmentChange provided - testing undefined branch
        />
      )

      // Open dialog via run button
      await user.click(screen.getByTestId('run-button'))
      await waitFor(() => {
        expect(screen.getByTestId('run-dialog-content')).toBeInTheDocument()
      })

      // Select an environment
      await user.click(environmentRow('Production'))

      // Click confirm - should not throw even without onEnvironmentChange
      await user.click(screen.getByTestId('run-dialog-run'))

      // onRun should still be called with the environment override
      expect(onRun).toHaveBeenCalledWith('current', TEST_ENV_IDS.production)
    })
  })

  describe('Read-only chrome', () => {
    it('renders the read-only chrome when showReadOnlyChrome is true', () => {
      render(<CanvasActionBar showReadOnlyChrome={true} />)
      expect(screen.getByLabelText('Read-only inspect mode')).toBeInTheDocument()
      expect(screen.getByLabelText('Edit Function')).toBeInTheDocument()
    })

    it('omits the read-only chrome when showReadOnlyChrome is false (default)', () => {
      render(<CanvasActionBar />)
      expect(screen.queryByLabelText('Read-only inspect mode')).not.toBeInTheDocument()
    })
  })
})

describe('CanvasActionBar - Runtime Options (REQ-3.2.1.2)', () => {
  const OFF = { logLevel: 'INFO', resetStateOnRun: false, pauseOnErrors: false, pauseOnFirstBlock: false } as const
  const optionsButton = () => screen.getByRole('button', { name: 'Runtime Options' })
  const comesBefore = (first: HTMLElement, second: HTMLElement) =>
    first.compareDocumentPosition(second) === Node.DOCUMENT_POSITION_FOLLOWING

  it('stands between Debug and Run', () => {
    render(<CanvasActionBar status="idle" />)
    expect(comesBefore(screen.getByTestId('debug-button'), optionsButton())).toBe(true)
    expect(comesBefore(optionsButton(), screen.getByTestId('run-button'))).toBe(true)
  })

  it.each(['running', 'paused'] as const)('stays right before Stop while %s, with every option usable', async (status) => {
    const onRuntimeOptionsChange = vi.fn()
    render(
      <CanvasActionBar
        status={status}
        runtimeOptions={OFF}
        runtimeDefaults={OFF}
        onRuntimeOptionsChange={onRuntimeOptionsChange}
      />,
    )
    const buttons = within(screen.getByTestId('toolbar-right-group')).getAllByRole('button')
    const stop = buttons.findIndex((button) => button.textContent === 'Stop')
    expect(stop).not.toBe(-1)
    expect(screen.getByRole('button', { name: 'Runtime Options' })).toBeInTheDocument()
    expect(stop - buttons.indexOf(optionsButton())).toBe(1)
    await userEvent.click(optionsButton())
    for (const box of screen.getAllByRole('checkbox')) expect(box).toBeEnabled()
    expect(screen.getByRole('combobox', { name: 'Log Level' })).toBeEnabled()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Pause on Errors' }))
    expect(onRuntimeOptionsChange).toHaveBeenCalledWith({ pauseOnErrors: true })
  })

  it.each(['running', 'paused'] as const)('shows Save and Edit as icons only while %s', (status) => {
    const { rerender } = render(<CanvasActionBar status="idle" isEditingTest isDirty />)
    expect(within(screen.getByRole('button', { name: 'Save' })).getByText('Save')).not.toHaveClass('sr-only')
    rerender(<CanvasActionBar status={status} isEditingTest isDirty />)
    for (const name of ['Save', 'Edit']) {
      const label = within(screen.getByRole('button', { name })).queryByText(name)
      expect(label === null || label.classList.contains('sr-only')).toBe(true)
    }
  })
})
