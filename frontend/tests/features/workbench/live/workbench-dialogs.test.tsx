/**
 * Tests for WorkbenchDialogs - the dialog cluster rendered by the workbench
 * container. Covers the inline edit-mode close nag (the heavy child dialogs are
 * stubbed so the test isolates the nag's Escape/backdrop dismissal).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const testForm = vi.hoisted(() => ({
  latestCreate: null as Record<string, unknown> | null,
  Stub(props: Record<string, unknown>) {
    if (!props.isOpen) return null
    if (props.mode === 'create') testForm.latestCreate = props
    const initial = props.initialValues as { name?: string } | undefined
    return <div data-testid="mock-test-form" data-mode={String(props.mode)} data-name={initial?.name ?? ''} />
  },
}))
vi.mock('@/features/workbench/common/test-form', () => ({ TestFormDialog: testForm.Stub }))
vi.mock('@/features/workbench/common/test-form/test-form-dialog', () => ({ TestFormDialog: testForm.Stub }))
const validationDialogProps = vi.fn()
vi.mock('@/features/workbench/common/canvas/dialogs/validation-error-dialog', () => ({
  ValidationErrorDialog: (props: { onFixAll?: () => void; onDeleteTest?: () => void }) => {
    validationDialogProps(props)
    return null
  },
}))
vi.mock('@/components/ui/confirmation-dialog', () => ({ ConfirmationDialog: () => null }))

import { WorkbenchDialogs } from '@/features/workbench/live/workbench-dialogs'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { useDeletedTestStore } from '@/features/workbench/stores/deleted-test-store'

type Props = Parameters<typeof WorkbenchDialogs>[0]

function makeProps(overrides: Partial<Props> = {}): Props {
  return {
    showSaveDialog: false,
    onCloseSaveDialog: vi.fn(),
    onSaveTest: vi.fn().mockResolvedValue(undefined),
    saveMode: 'edit',
    showCloseConfirmDialog: false,
    onCloseConfirmDialog: vi.fn(),
    onSaveAndClose: vi.fn().mockResolvedValue(undefined),
    onDiscardAndClose: vi.fn(),
    onDiscardAndStay: vi.fn().mockResolvedValue(undefined),
    isSaving: false,
    isDirty: false,
    executionActive: false,
    sessionArtifactCount: 0,
    uploadCount: 0,
    showResetConfirmDialog: false,
    onCancelResetConfirm: vi.fn(),
    onConfirmReset: vi.fn(),
    showEditModeNag: false,
    onCloseEditModeNag: vi.fn(),
    showFunctionViewLeaveNotice: false,
    onAcknowledgeFunctionViewLeave: vi.fn(),
    onCancelFunctionViewLeave: vi.fn(),
    showSwitchTestDialog: false,
    currentTestName: null,
    onViewPendingWorkflow: vi.fn(),
    onSaveAndSwitch: vi.fn().mockResolvedValue(undefined),
    onDiscardAndSwitch: vi.fn(),
    isRunning: false,
    pendingDeleteVarId: null,
    pendingDeleteVarName: '',
    pendingDeleteDescription: '',
    onCloseDeleteVar: vi.fn(),
    onConfirmDeleteVar: vi.fn(),
    editingTestId: null,
    editingTestName: null,
    showEditMetadataDialog: false,
    onCloseEditMetadata: vi.fn(),
    onSaveMetadata: vi.fn().mockResolvedValue(undefined),
    deletedTestInfo: null,
    onDismissDeletedTest: vi.fn(),
    showValidationErrorDialog: false,
    validationFatal: false,
    validationErrors: [],
    validationMode: 'save',
    isFixingTest: false,
    onValidationClose: vi.fn(),
    ...overrides,
  }
}

describe('WorkbenchDialogs - validation dialog actions', () => {
  function lastValidationProps(): { onFixAll?: () => void; onDeleteTest?: () => void } {
    const calls = validationDialogProps.mock.calls
    return calls[calls.length - 1][0] as { onFixAll?: () => void; onDeleteTest?: () => void }
  }

  it('starts Fix All and the fatal delete, and leaves each to report itself', async () => {
    const onFixAll = vi.fn().mockRejectedValue(new Error('fix failed'))
    const onDeleteFatalTest = vi.fn().mockRejectedValue(new Error('delete failed'))
    render(<WorkbenchDialogs {...makeProps({ onFixAll, onDeleteFatalTest })} />)

    const props = lastValidationProps()
    props.onFixAll?.()
    props.onDeleteTest?.()

    expect(onFixAll).toHaveBeenCalled()
    expect(onDeleteFatalTest).toHaveBeenCalled()
    await Promise.resolve()
  })

  it('offers neither action when the container did not supply it', () => {
    render(<WorkbenchDialogs {...makeProps()} />)

    const props = lastValidationProps()
    expect(props.onFixAll).toBeUndefined()
    expect(props.onDeleteTest).toBeUndefined()
  })
})

describe('WorkbenchDialogs - close confirmation', () => {
  it('runs Discard and Stay and swallows a failure it already reported', async () => {
    const user = userEvent.setup()
    const onDiscardAndStay = vi.fn().mockRejectedValue(new Error('Test not found'))
    render(<WorkbenchDialogs {...makeProps({ showCloseConfirmDialog: true, isDirty: true, onDiscardAndStay })} />)
    expect(onDiscardAndStay).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Discard and Stay' }))

    expect(onDiscardAndStay).toHaveBeenCalledTimes(1)
    await Promise.resolve()
  })
})

describe('WorkbenchDialogs - edit-mode close nag', () => {
  it('dismisses the nag via Escape, calling onCloseEditModeNag', async () => {
    const user = userEvent.setup()
    const onCloseEditModeNag = vi.fn()
    render(<WorkbenchDialogs {...makeProps({ showEditModeNag: true, onCloseEditModeNag })} />)

    expect(screen.getByTestId('edit-mode-nag-modal')).toBeInTheDocument()
    await user.keyboard('{Escape}')

    expect(onCloseEditModeNag).toHaveBeenCalled()
  })
})

describe('WorkbenchDialogs - library View leave notice', () => {
  it('says the draft is dropped and passes OK on', async () => {
    const user = userEvent.setup()
    const onAcknowledgeFunctionViewLeave = vi.fn()
    render(
      <WorkbenchDialogs
        {...makeProps({ showFunctionViewLeaveNotice: true, onAcknowledgeFunctionViewLeave })}
      />,
    )

    const notice = screen.getByTestId('function-view-leave-notice')
    expect(within(notice).getByText('Function still in edit mode')).toBeInTheDocument()
    expect(notice).toHaveTextContent("Leaving the View drops this Function's unpublished draft.")
    expect(screen.queryByTestId('edit-mode-nag-modal')).not.toBeInTheDocument()
    await user.click(within(notice).getByRole('button', { name: 'OK' }))

    expect(onAcknowledgeFunctionViewLeave).toHaveBeenCalledOnce()
  })

  it('treats Escape as cancel, so a stray key never drops the draft', async () => {
    const user = userEvent.setup()
    const onAcknowledgeFunctionViewLeave = vi.fn()
    const onCancelFunctionViewLeave = vi.fn()
    render(
      <WorkbenchDialogs
        {...makeProps({
          showFunctionViewLeaveNotice: true,
          onAcknowledgeFunctionViewLeave,
          onCancelFunctionViewLeave,
        })}
      />,
    )

    await user.keyboard('{Escape}')

    expect(onCancelFunctionViewLeave).toHaveBeenCalledOnce()
    expect(onAcknowledgeFunctionViewLeave).not.toHaveBeenCalled()
  })
})

describe('WorkbenchDialogs - deleted test dialog', () => {
  const deletedTestInfo = { testId: 'test-42', testName: 'Payment smoke' }
  const DRAFT_KEY = 'wave-workbench-draft'

  /** A canvas holding one block, open on the test the dialog names. */
  function seedOpenTest(): void {
    useWorkflowStore.getState().reset()
    useDeletedTestStore.getState().clear()
    useDeletedTestStore.getState().raise(deletedTestInfo)
    useWorkflowStore.getState().setEditingTest('test-42', 'Payment smoke')
    useWorkflowStore.getState().setNodes([
      { id: 'n1', type: 'workflowNode', position: { x: 0, y: 0 }, data: {} },
    ] as Parameters<ReturnType<typeof useWorkflowStore.getState>['setNodes']>[0])
    localStorage.setItem(DRAFT_KEY, '{"nodes":[],"edges":[]}')
  }

  /** The New Test dialogs on screen in create mode. */
  function openCreateDialogs(): HTMLElement[] {
    return screen.queryAllByTestId('mock-test-form').filter((el) => el.dataset.mode === 'create')
  }

  beforeEach(() => {
    testForm.latestCreate = null
    seedOpenTest()
  })

  afterEach(() => {
    localStorage.removeItem(DRAFT_KEY)
  })

  it('names the test and says it is gone from the server and what Close does', () => {
    render(<WorkbenchDialogs {...makeProps({ deletedTestInfo, isDirty: false })} />)

    const modal = within(screen.getByTestId('deleted-test-modal'))
    expect(modal.getByRole('heading', { name: 'Test not found' })).toBeInTheDocument()
    expect(modal.getByText(/"Payment smoke"/)).toBeInTheDocument()
    expect(modal.getByText(/is no longer on the server/)).toBeInTheDocument()
    expect(modal.getByText(/Close clears the canvas and starts a new draft/)).toBeInTheDocument()
  })

  it('offers Close as its only action on a clean canvas', async () => {
    const user = userEvent.setup()
    const onDismissDeletedTest = vi.fn()
    render(
      <WorkbenchDialogs
        {...makeProps({ deletedTestInfo, onDismissDeletedTest, isDirty: false })}
      />,
    )

    const buttons = within(screen.getByTestId('deleted-test-modal')).getAllByRole('button')
    expect(buttons).toHaveLength(1)
    expect(buttons[0]).toHaveTextContent('Close')

    await user.click(buttons[0])
    expect(onDismissDeletedTest).toHaveBeenCalled()
  })

  it('offers to save the work as a new test, keep it as a draft, or discard it', async () => {
    const user = userEvent.setup()
    const onDismissDeletedTest = vi.fn()
    render(
      <WorkbenchDialogs
        {...makeProps({ deletedTestInfo, onDismissDeletedTest, isDirty: true })}
      />,
    )

    const modal = within(screen.getByTestId('deleted-test-modal'))
    expect(modal.getByRole('heading', { name: 'Test not found' })).toBeInTheDocument()
    expect(
      modal.getByText(
        'The test "Payment smoke" is no longer on the server, so your changes cannot be saved to it. Save them as a new test, keep them on the canvas as a draft, or discard them.',
      ),
    ).toBeInTheDocument()

    const buttons = modal.getAllByRole('button')
    expect(buttons.map((button) => button.textContent)).toEqual([
      'Discard changes',
      'Keep on canvas',
      'Save as new test',
    ])
    expect(buttons[0]).toHaveClass('btn-danger')
    expect(buttons[1]).toHaveClass('btn-secondary')
    expect(buttons[2]).toHaveClass('btn-primary')
    await waitFor(() => expect(buttons[2]).toHaveFocus())

    await user.click(buttons[0])
    expect(onDismissDeletedTest).toHaveBeenCalled()
  })

  it('opens the New Test dialog with the deleted test name and keeps the work as an unbound draft', async () => {
    const user = userEvent.setup()
    const onSaveTest = vi.fn().mockResolvedValue(undefined)
    const onDismissDeletedTest = vi.fn()
    render(
      <WorkbenchDialogs
        {...makeProps({ deletedTestInfo, onDismissDeletedTest, onSaveTest, isDirty: true })}
      />,
    )
    expect(openCreateDialogs()).toHaveLength(0)

    await user.click(
      within(screen.getByTestId('deleted-test-modal')).getByRole('button', { name: 'Save as new test' }),
    )

    const state = useWorkflowStore.getState()
    expect(state.editingTestId).toBeNull()
    expect(state.nodes).toHaveLength(1)
    expect(useDeletedTestStore.getState().info).toBeNull()
    expect(onDismissDeletedTest).not.toHaveBeenCalled()
    const created = openCreateDialogs()
    expect(created).toHaveLength(1)
    expect(created[0]).toHaveAttribute('data-name', 'Payment smoke')

    const payload = { name: 'Payment smoke', description: '', tags: [] }
    await (testForm.latestCreate?.onSave as (p: unknown) => Promise<void>)(payload)
    expect(onSaveTest).toHaveBeenCalledWith(payload)
  })

  it('keeps the New Test start values across a parent re-render, so a rejected save keeps its error on screen', async () => {
    const user = userEvent.setup()
    const props = makeProps({ deletedTestInfo, isDirty: true })
    const { rerender } = render(<WorkbenchDialogs {...props} />)
    await user.click(
      within(screen.getByTestId('deleted-test-modal')).getByRole('button', { name: 'Save as new test' }),
    )
    const firstRender = testForm.latestCreate
    expect(firstRender?.initialValues).toEqual({ name: 'Payment smoke' })

    rerender(<WorkbenchDialogs {...props} isSaving />)

    expect(testForm.latestCreate, 'the New Test dialog rendered again').not.toBe(firstRender)
    expect(testForm.latestCreate?.initialValues).toBe(firstRender?.initialValues)
  })

  it('leaves the work on the canvas as a draft when the New Test dialog is canceled', async () => {
    const user = userEvent.setup()
    render(<WorkbenchDialogs {...makeProps({ deletedTestInfo, isDirty: true })} />)

    await user.click(
      within(screen.getByTestId('deleted-test-modal')).getByRole('button', { name: 'Save as new test' }),
    )
    const created = openCreateDialogs()
    expect(created).toHaveLength(1)
    act(() => (testForm.latestCreate?.onClose as () => void)())

    expect(openCreateDialogs()).toHaveLength(0)
    const state = useWorkflowStore.getState()
    expect(state.editingTestId).toBeNull()
    expect(state.nodes).toHaveLength(1)
    expect(state.isDirty).toBe(true)
    expect(screen.queryByTestId('deleted-test-modal')).not.toBeInTheDocument()
  })

  it('keeps the work on the canvas and drops only the test identity', async () => {
    const user = userEvent.setup()
    const onDismissDeletedTest = vi.fn()
    render(
      <WorkbenchDialogs
        {...makeProps({ deletedTestInfo, onDismissDeletedTest, isDirty: true })}
      />,
    )

    const modal = within(screen.getByTestId('deleted-test-modal'))
    await user.click(modal.getByRole('button', { name: 'Keep on canvas' }))

    const state = useWorkflowStore.getState()
    expect(useDeletedTestStore.getState().info).toBeNull()
    expect(state.nodes).toHaveLength(1)
    expect(state.isDirty).toBe(true)
    expect(state.editingTestId).toBeNull()
    expect(localStorage.getItem(DRAFT_KEY)).toBe('{"nodes":[],"edges":[]}')
    expect(onDismissDeletedTest).not.toHaveBeenCalled()
  })

  it('takes Keep on canvas when the user presses Escape, never the discard', async () => {
    const user = userEvent.setup()
    const onDismissDeletedTest = vi.fn()
    render(
      <WorkbenchDialogs
        {...makeProps({ deletedTestInfo, onDismissDeletedTest, isDirty: true })}
      />,
    )

    await user.keyboard('{Escape}')

    const state = useWorkflowStore.getState()
    expect(useDeletedTestStore.getState().info).toBeNull()
    expect(state.nodes).toHaveLength(1)
    expect(state.editingTestId).toBeNull()
    expect(onDismissDeletedTest).not.toHaveBeenCalled()
  })

  it('ignores Escape on a clean canvas, where the only action clears the canvas', async () => {
    const user = userEvent.setup()
    const onDismissDeletedTest = vi.fn()
    render(
      <WorkbenchDialogs
        {...makeProps({ deletedTestInfo, onDismissDeletedTest, isDirty: false })}
      />,
    )

    await user.keyboard('{Escape}')

    expect(screen.getByTestId('deleted-test-modal')).toBeInTheDocument()
    expect(useDeletedTestStore.getState().info).toEqual(deletedTestInfo)
    expect(useWorkflowStore.getState().editingTestId).toBe('test-42')
    expect(onDismissDeletedTest).not.toHaveBeenCalled()
  })

  it('reads without a name when the canvas never had one', () => {
    render(
      <WorkbenchDialogs
        {...makeProps({ deletedTestInfo: { testId: 'test-42', testName: null }, isDirty: false })}
      />,
    )

    const modal = within(screen.getByTestId('deleted-test-modal'))
    expect(modal.getByText(/^The test is no longer on the server\./)).toBeInTheDocument()
  })

  it('opens the New Test dialog with an empty name when the deleted test had none', async () => {
    const user = userEvent.setup()
    render(
      <WorkbenchDialogs
        {...makeProps({ deletedTestInfo: { testId: 'test-42', testName: null }, isDirty: true })}
      />,
    )

    await user.click(
      within(screen.getByTestId('deleted-test-modal')).getByRole('button', { name: 'Save as new test' }),
    )

    const created = openCreateDialogs()
    expect(created).toHaveLength(1)
    expect(created[0]).toHaveAttribute('data-name', '')
    expect(testForm.latestCreate?.initialValues).toEqual({ name: '' })
    expect(useWorkflowStore.getState().editingTestId).toBeNull()
  })
})

describe('WorkbenchDialogs - saved version is newer dialog', () => {
  it('keeps the saved version when the user presses Escape, never the restore', async () => {
    const user = userEvent.setup()
    const onKeepSavedVersion = vi.fn()
    const onRestoreDraftEdits = vi.fn()
    render(
      <WorkbenchDialogs
        {...makeProps({ newerSavedVersionName: 'Checkout', onKeepSavedVersion, onRestoreDraftEdits })}
      />,
    )
    expect(screen.getByRole('dialog', { name: 'Saved version is newer' })).toBeInTheDocument()

    await user.keyboard('{Escape}')

    expect(onKeepSavedVersion).toHaveBeenCalledTimes(1)
    expect(onRestoreDraftEdits).not.toHaveBeenCalled()
  })

  it('keeps the last test name in its body while it closes, never "null"', () => {
    const { rerender } = render(<WorkbenchDialogs {...makeProps({ newerSavedVersionName: 'Checkout' })} />)
    expect(screen.getByRole('dialog', { name: 'Saved version is newer' })).toHaveTextContent(
      '"Checkout" was saved again after your last edits.',
    )

    const shown: string[] = []
    const observer = new MutationObserver((records) => {
      for (const record of records) shown.push(record.target.textContent ?? '')
    })
    observer.observe(document.body, { subtree: true, childList: true, characterData: true })
    rerender(<WorkbenchDialogs {...makeProps({ newerSavedVersionName: null })} />)
    for (const record of observer.takeRecords()) shown.push(record.target.textContent ?? '')
    observer.disconnect()

    expect(shown.join('\n')).not.toContain('"null"')
  })
})
