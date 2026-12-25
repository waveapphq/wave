/**
 * Tests for useTestClose hook
 *
 * Verifies close-workflow orchestration: dirty check, confirm dialog,
 * save-and-close (existing test direct save), discard-and-close,
 * switch-test dialog handlers (save-and-switch, discard-and-switch,
 * view pending workflow).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useTestClose } from '@/features/workbench/live/use-test-close'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { usePageBlockStore } from '@/stores/page-block-store'
import { useDeletedTestStore } from '@/features/workbench/stores/deleted-test-store'
import { getSessionId } from '@/lib/session-identity'
import { buildVariablesPayload } from '@/features/workbench/live/save-utils'
import { createSimpleRouterWrapper } from '../../../utils/router-test-utils'

// ---------------------------------------------------------------------------
// Mock: react-router-dom navigate
// ---------------------------------------------------------------------------
const mockNavigate = vi.fn()
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>()
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  }
})

// ---------------------------------------------------------------------------
// Mock: toast (the hook reports a failed save where the user is looking)
// ---------------------------------------------------------------------------
const mockToastError = vi.fn()
vi.mock('@/components/ui/toast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/ui/toast')>()),
  useToast: () => ({ error: mockToastError }),
}))

// ---------------------------------------------------------------------------
// Mock: workflow store
// ---------------------------------------------------------------------------
vi.mock('@/features/workbench/stores/workflow-store')

// ---------------------------------------------------------------------------
// Mock: @/api/tests (dynamic import)
// ---------------------------------------------------------------------------
const mockUpdateTest = vi.fn()
const mockFetchTestWorkflow = vi.fn()
vi.mock('@/features/tests/api/crud', () => ({
  updateTest: (...args: unknown[]) => mockUpdateTest(...args),
  fetchTestWorkflow: (...args: unknown[]) => mockFetchTestWorkflow(...args),
}))

// ---------------------------------------------------------------------------
// Store helpers
// ---------------------------------------------------------------------------
const storeFns = {
  isDirty: false,
  dirtyConfigNodeIds: [] as string[],
  nodes: [] as Array<{ id: string; data: Record<string, unknown> }>,
  edges: [] as Array<{ id: string; source: string; target: string }>,
  reset: vi.fn(),
  markSaved: vi.fn(),
  setPulseValidationNodeIds: vi.fn(),
  requestFitView: vi.fn(),
  editingTestId: null as string | null,
  editingTestName: null as string | null,
  clearEditingTest: vi.fn(),
  // Discard-and-Stay revert + edit-mode close nag store surface.
  setNodes: vi.fn(),
  setEdges: vi.fn(),
  hasEditModeNodes: (() => false) as () => boolean,
  functionViewMode: null as { functionId: string; version: string; editable: boolean } | null,
  variables: [] as Array<{ id: string; name: string; value: unknown; type: string }>,
  setSaveInFlight: vi.fn(),
  setNodeTree: vi.fn(),
  drillPath: [] as Array<{ nodeId: string }>,
  openPublishEditModeDialog: vi.fn(),
  revertFunctionView: vi.fn(),
}

function setupStore(overrides: Partial<typeof storeFns> = {}) {
  const state = { ...storeFns, ...overrides }
  vi.mocked(useWorkflowStore).mockImplementation((selector: unknown) => {
    return (selector as (s: typeof state) => unknown)(state)
  })
  // The save-error path reads the open test off the store outside React.
  Object.assign(vi.mocked(useWorkflowStore), { getState: () => state })
  return state
}

// ---------------------------------------------------------------------------
// Params helpers
// ---------------------------------------------------------------------------
function createParams(overrides: Partial<ReturnType<typeof defaultParams>> = {}) {
  return { ...defaultParams(), ...overrides }
}

function defaultParams() {
  return {
    executionActive: false,
    onCanvasClosed: undefined as (() => void) | undefined,
    pendingEditTestId: null as string | null,
    setPendingEditTestId: vi.fn(),
    loadTest: vi.fn().mockResolvedValue(undefined),
    clearDraft: vi.fn(),
    resetWorkbenchRun: vi.fn(),
    setIsDirectSaving: vi.fn(),
    saveAndCloseModeRef: { current: false },
    setShowSaveDialog: vi.fn(),
    setValidationErrors: vi.fn(),
    setValidationFatal: vi.fn(),
    setValidationMode: vi.fn(),
    setShowValidationErrorDialog: vi.fn(),
  }
}

// ---------------------------------------------------------------------------
// Render helper
// ---------------------------------------------------------------------------
const wrapper = createSimpleRouterWrapper(['/workbench'])

function renderCloseHook(paramOverrides: Partial<ReturnType<typeof defaultParams>> = {}, storeOverrides: Partial<typeof storeFns> = {}) {
  setupStore(storeOverrides)
  const params = createParams(paramOverrides)
  return {
    params,
    ...renderHook(() => useTestClose(params), { wrapper }),
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('useTestClose', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    usePageBlockStore.setState({ block: null, retrying: false })
    useDeletedTestStore.setState({ info: null })
    // Reset store defaults
    storeFns.isDirty = false
    storeFns.nodes = []
    storeFns.edges = []
    storeFns.editingTestId = null
    storeFns.editingTestName = null
    storeFns.reset = vi.fn()
    storeFns.markSaved = vi.fn()
    storeFns.setPulseValidationNodeIds = vi.fn()
    storeFns.requestFitView = vi.fn()
    storeFns.clearEditingTest = vi.fn()
    storeFns.setNodes = vi.fn()
    storeFns.setEdges = vi.fn()
    storeFns.hasEditModeNodes = () => false
  })

  describe('initial state', () => {
    it('returns dialog state as closed', () => {
      const { result } = renderCloseHook()
      expect(result.current.showCloseConfirmDialog).toBe(false)
      expect(result.current.showSwitchTestDialog).toBe(false)
    })

    it('returns all handler functions', () => {
      const { result } = renderCloseHook()
      expect(typeof result.current.handleClose).toBe('function')
      expect(typeof result.current.handleSaveAndClose).toBe('function')
      expect(typeof result.current.handleDiscardAndClose).toBe('function')
      expect(typeof result.current.handleCloseConfirmDialog).toBe('function')
      expect(typeof result.current.handleSwitchTestSave).toBe('function')
      expect(typeof result.current.handleSwitchTestDiscard).toBe('function')
      expect(typeof result.current.handleViewPendingWorkflow).toBe('function')
    })

    it('returns dialog setters', () => {
      const { result } = renderCloseHook()
      expect(typeof result.current.setShowCloseConfirmDialog).toBe('function')
      expect(typeof result.current.setShowSwitchTestDialog).toBe('function')
    })
  })

  describe('handleClose', () => {
    it('opens close confirm dialog when dirty', () => {
      const { result } = renderCloseHook({}, { isDirty: true })
      act(() => { result.current.handleClose() })
      expect(result.current.showCloseConfirmDialog).toBe(true)
    })

    it('opens close confirm dialog when execution is active', () => {
      const { result } = renderCloseHook({ executionActive: true })
      act(() => { result.current.handleClose() })
      expect(result.current.showCloseConfirmDialog).toBe(true)
    })

    it('resets canvas immediately when clean and no execution', () => {
      const state = setupStore({ isDirty: false })
      const params = createParams({ executionActive: false })
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      act(() => { result.current.handleClose() })

      expect(state.reset).toHaveBeenCalledOnce()
      expect(params.clearDraft).toHaveBeenCalledOnce()
      expect(state.clearEditingTest).toHaveBeenCalledOnce()
      expect(state.requestFitView).toHaveBeenCalledWith({ padding: 0.2, duration: 0 })
      expect(result.current.showCloseConfirmDialog).toBe(false)
    })
  })

  describe('onCanvasClosed (browse-away seam)', () => {
    it('fires before the clean-close canvas reset', () => {
      const onCanvasClosed = vi.fn()
      const state = setupStore({ editingTestId: 'test-1', editingTestName: 'T' })
      const params = createParams({ onCanvasClosed })
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      act(() => { result.current.handleClose() })

      expect(onCanvasClosed).toHaveBeenCalledOnce()
      expect(onCanvasClosed.mock.invocationCallOrder[0]).toBeLessThan(
        state.reset.mock.invocationCallOrder[0],
      )
    })

    it('fires on Discard-and-Close', () => {
      const onCanvasClosed = vi.fn()
      const { result } = renderCloseHook({ onCanvasClosed })

      act(() => { result.current.handleDiscardAndClose() })

      expect(onCanvasClosed).toHaveBeenCalledOnce()
    })

    it('does not fire when the close only opens the confirm dialog', () => {
      const onCanvasClosed = vi.fn()
      const { result } = renderCloseHook({ onCanvasClosed }, { isDirty: true })

      act(() => { result.current.handleClose() })

      expect(onCanvasClosed).not.toHaveBeenCalled()
    })

    it('fires when the edit-mode nag finalizes the close', () => {
      const onCanvasClosed = vi.fn()
      const { result } = renderCloseHook({ onCanvasClosed })

      act(() => { result.current.handleCloseEditModeNag() })

      expect(onCanvasClosed).toHaveBeenCalledOnce()
    })
  })

  describe('handleSaveAndClose', () => {
    it('opens save dialog for draft (no editingTestId)', async () => {
      const params = createParams()
      setupStore({ editingTestId: null, editingTestName: null })
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      await act(async () => { await result.current.handleSaveAndClose() })

      expect(params.saveAndCloseModeRef.current).toBe(true)
      expect(params.setShowSaveDialog).toHaveBeenCalledWith(true)
    })

    it('direct-saves existing test successfully', async () => {
      const testNodes = [{ id: 'n1', data: { label: 'Test' } }]
      const testEdges = [{ id: 'e1', source: 'n1', target: 'n2' }]
      const testVariables = [{ id: 'v1', name: 'base_url', value: 'https://example.test', type: 'string' }]
      const state = setupStore({
        editingTestId: 'test-42',
        editingTestName: 'My Test',
        nodes: testNodes,
        edges: testEdges,
        variables: testVariables,
        setSaveInFlight: vi.fn(),
      })
      mockUpdateTest.mockResolvedValueOnce({ id: 'test-42' })
      const params = createParams()
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      await act(async () => { await result.current.handleSaveAndClose() })

      expect(params.setIsDirectSaving).toHaveBeenCalledWith(true)
      expect(mockUpdateTest).toHaveBeenCalledWith('test-42', {
        name: 'My Test',
        workflow: { nodes: testNodes, edges: testEdges },
        variables: buildVariablesPayload(testVariables as Parameters<typeof buildVariablesPayload>[0]),
      }, getSessionId())
      expect(state.setSaveInFlight).toHaveBeenCalledWith(true)
      expect(state.setSaveInFlight).toHaveBeenLastCalledWith(false)
      expect(state.markSaved).toHaveBeenCalledOnce()
      expect(state.setPulseValidationNodeIds).toHaveBeenCalledWith([])
      expect(params.clearDraft).toHaveBeenCalledOnce()
      expect(params.resetWorkbenchRun).toHaveBeenCalledOnce()
      expect(state.clearEditingTest).toHaveBeenCalledOnce()
      expect(state.reset).toHaveBeenCalledOnce()
      expect(params.setIsDirectSaving).toHaveBeenCalledWith(false)
    })

    it('loads pending test after save when pendingEditTestId is set', async () => {
      setupStore({
        editingTestId: 'test-42',
        editingTestName: 'My Test',
      })
      mockUpdateTest.mockResolvedValueOnce({ id: 'test-42' })
      const params = createParams({ pendingEditTestId: 'test-99' })
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      await act(async () => { await result.current.handleSaveAndClose() })

      expect(params.setPendingEditTestId).toHaveBeenCalledWith(null)
      expect(params.loadTest).toHaveBeenCalledWith('test-99')
    })

    it('handles 422 validation error from API', async () => {
      setupStore({
        editingTestId: 'test-42',
        editingTestName: 'My Test',
      })
      const apiError = {
        status: 422,
        details: [
          { path: 'nodes.0', node_id: 'n1', node_label: 'Shell Script', code: 'MISSING_PARAM', message: 'Missing param' },
          { path: 'nodes.1', node_id: 'n2', code: 'BAD_VALUE', message: 'Bad value' },
        ],
      }
      mockUpdateTest.mockRejectedValueOnce(apiError)
      const params = createParams()
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      await act(async () => { await result.current.handleSaveAndClose() })

      expect(params.setValidationErrors).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ code: 'MISSING_PARAM', node_id: 'n1' }),
          expect.objectContaining({ code: 'BAD_VALUE', node_id: 'n2' }),
        ])
      )
      expect(params.setValidationFatal).toHaveBeenCalledWith(false)
      expect(params.setValidationMode).toHaveBeenCalledWith('save')
      expect(params.setShowValidationErrorDialog).toHaveBeenCalledWith(true)
      expect(params.setIsDirectSaving).toHaveBeenCalledWith(false)
    })

    it('reports a non-422 save error instead of closing silently', async () => {
      const state = setupStore({
        editingTestId: 'test-42',
        editingTestName: 'My Test',
      })
      const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      mockUpdateTest.mockRejectedValueOnce(new Error('Network error'))
      const params = createParams()
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      await act(async () => { await result.current.handleSaveAndClose() })

      expect(mockToastError).toHaveBeenCalledWith('Network error', 'Save Failed')
      expect(consoleSpy).toHaveBeenCalledWith('Direct save failed:', expect.any(Error))
      expect(params.setIsDirectSaving).toHaveBeenCalledWith(false)
      // The canvas stays open: nothing was saved.
      expect(state.reset).not.toHaveBeenCalled()
      consoleSpy.mockRestore()
    })

    it('raises the not-found dialog when the open test is gone, and keeps the canvas', async () => {
      const state = setupStore({ editingTestId: 'test-42', editingTestName: 'My Test' })
      const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      mockUpdateTest.mockRejectedValueOnce(
        Object.assign(new Error("Test with ID 'test-42' not found"), { status: 404 }),
      )
      const params = createParams()
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      await act(async () => { await result.current.handleSaveAndClose() })

      expect(useDeletedTestStore.getState().info).toEqual({
        testId: 'test-42',
        testName: 'My Test',
      })
      expect(mockToastError).not.toHaveBeenCalled()
      expect(consoleSpy).not.toHaveBeenCalled()
      // Nothing was saved, so the canvas keeps the work and stays open.
      expect(state.markSaved).not.toHaveBeenCalled()
      expect(state.reset).not.toHaveBeenCalled()
      expect(params.setIsDirectSaving).toHaveBeenCalledWith(false)
      consoleSpy.mockRestore()
    })

    it('closes confirm dialog before saving', async () => {
      setupStore({ editingTestId: null })
      const params = createParams()
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      // Open dialog first
      act(() => { result.current.setShowCloseConfirmDialog(true) })
      expect(result.current.showCloseConfirmDialog).toBe(true)

      await act(async () => { await result.current.handleSaveAndClose() })
      expect(result.current.showCloseConfirmDialog).toBe(false)
    })
  })

  describe('handleDiscardAndClose', () => {
    it('resets and clears all state', () => {
      const state = setupStore()
      const params = createParams()
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      act(() => { result.current.handleDiscardAndClose() })

      expect(result.current.showCloseConfirmDialog).toBe(false)
      expect(params.clearDraft).toHaveBeenCalledOnce()
      expect(state.reset).toHaveBeenCalledOnce()
      expect(params.resetWorkbenchRun).toHaveBeenCalledOnce()
      expect(state.clearEditingTest).toHaveBeenCalledOnce()
      expect(state.requestFitView).toHaveBeenCalledWith({ padding: 0.2, duration: 0 })
    })

    it('loads pending test if pendingEditTestId is set', () => {
      setupStore()
      const params = createParams({ pendingEditTestId: 'test-99' })
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      act(() => { result.current.handleDiscardAndClose() })

      expect(params.setPendingEditTestId).toHaveBeenCalledWith(null)
      expect(params.loadTest).toHaveBeenCalledWith('test-99')
    })
  })

  describe('handleDiscardAndStay', () => {
    it('reloads the saved test through the open path, variables included, and keeps it open', async () => {
      const state = setupStore({
        editingTestId: 'test-1',
        editingTestName: 'My Test',
        isDirty: true,
      })
      const params = createParams()
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      act(() => {
        result.current.setShowCloseConfirmDialog(true)
      })
      await act(async () => {
        await result.current.handleDiscardAndStay()
      })

      expect(result.current.showCloseConfirmDialog).toBe(false)
      expect(vi.mocked(params.loadTest).mock.calls.map(([testId]) => testId)).toContain('test-1')
      expect(state.clearEditingTest).not.toHaveBeenCalled()
      expect(state.markSaved).not.toHaveBeenCalled()
      expect(mockFetchTestWorkflow).not.toHaveBeenCalled()
    })

    it('reloads the saved test with the breakpoints kept, under the saved test label', async () => {
      setupStore({ editingTestId: 'test-1', editingTestName: 'My Test', isDirty: true })
      const params = createParams()
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      await act(async () => {
        await result.current.handleDiscardAndStay()
      })

      expect(params.loadTest).toHaveBeenCalledWith('test-1', { blockLabel: 'saved test', keepBreakpoints: true })
    })

    it('returns early without a reload when there is no editing test', async () => {
      const state = setupStore({ editingTestId: null })
      const params = createParams()
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      await act(async () => {
        await result.current.handleDiscardAndStay()
      })

      expect(params.loadTest).not.toHaveBeenCalled()
      expect(mockFetchTestWorkflow).not.toHaveBeenCalled()
      expect(state.setNodes).not.toHaveBeenCalled()
    })
  })

  describe('edit-mode close nag', () => {
    it('exposes the nag state + setter', () => {
      const { result } = renderCloseHook()
      expect(typeof result.current.setShowEditModeNag).toBe('function')
      expect(result.current.showEditModeNag).toBe(false)
    })

    // A dirty close shows the confirm dialog first; the nag is deferred to the
    // chosen close action (it is irrelevant if the user then discards).
    it('opens the confirm dialog without a nag when dirty, even with edit-mode Functions', () => {
      const params = createParams()
      setupStore({ editingTestId: 'test-1', isDirty: true, hasEditModeNodes: () => true })
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      act(() => {
        result.current.handleClose()
      })

      expect(result.current.showCloseConfirmDialog).toBe(true)
      expect(result.current.showEditModeNag).toBe(false)
    })

    // A clean close of an already-saved edit-mode test nags directly, deferring
    // the reset so the canvas stays visible behind the nag.
    it('pops the nag on a clean close when a Function is in edit mode, deferring the reset', () => {
      const params = createParams()
      const state = setupStore({ editingTestId: 'test-1', isDirty: false, hasEditModeNodes: () => true })
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      act(() => {
        result.current.handleClose()
      })

      expect(result.current.showEditModeNag).toBe(true)
      expect(state.reset).not.toHaveBeenCalled()
    })

    // Save-and-Close persists the edit-mode markers, so it nags before the
    // canvas resets.
    it('pops the nag after Save-and-Close when a Function is in edit mode, deferring the reset', async () => {
      mockUpdateTest.mockResolvedValueOnce({ id: 'test-42' })
      const state = setupStore({
        editingTestId: 'test-42',
        editingTestName: 'My Test',
        hasEditModeNodes: () => true,
      })
      const params = createParams()
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      await act(async () => {
        await result.current.handleSaveAndClose()
      })

      expect(result.current.showEditModeNag).toBe(true)
      expect(state.reset).not.toHaveBeenCalled()
    })

    // Discard-and-Close throws the edit-mode changes away, so the nag is not
    // relevant and must not fire.
    it('does NOT pop the nag on Discard-and-Close', () => {
      const state = setupStore({ editingTestId: 'test-1', hasEditModeNodes: () => true })
      const params = createParams()
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      act(() => {
        result.current.handleDiscardAndClose()
      })

      expect(result.current.showEditModeNag).toBeFalsy()
      expect(state.reset).toHaveBeenCalledOnce()
    })

    it('handleCloseEditModeNag dismisses the nag and resets the canvas', () => {
      const params = createParams()
      const state = setupStore({ editingTestId: 'test-1', isDirty: false, hasEditModeNodes: () => true })
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      act(() => {
        result.current.handleClose()
      })
      expect(result.current.showEditModeNag).toBe(true)

      act(() => {
        result.current.handleCloseEditModeNag()
      })

      expect(result.current.showEditModeNag).toBe(false)
      expect(state.reset).toHaveBeenCalledOnce()
      expect(state.clearEditingTest).toHaveBeenCalledOnce()
    })
  })

  describe('handleCloseConfirmDialog (Cancel)', () => {
    it('closes confirm dialog and clears pending test id', () => {
      setupStore()
      const params = createParams()
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      // Open dialog
      act(() => { result.current.setShowCloseConfirmDialog(true) })
      expect(result.current.showCloseConfirmDialog).toBe(true)

      act(() => { result.current.handleCloseConfirmDialog() })
      expect(result.current.showCloseConfirmDialog).toBe(false)
      expect(params.setPendingEditTestId).toHaveBeenCalledWith(null)
    })
  })

  describe('handleSwitchTestSave', () => {
    it('opens save dialog for draft (no editingTestId)', async () => {
      setupStore({ editingTestId: null, editingTestName: null })
      const params = createParams()
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      await act(async () => { await result.current.handleSwitchTestSave() })

      expect(params.saveAndCloseModeRef.current).toBe(true)
      expect(params.setShowSaveDialog).toHaveBeenCalledWith(true)
    })

    it('direct-saves and switches to pending test', async () => {
      const state = setupStore({
        editingTestId: 'test-42',
        editingTestName: 'Old Test',
        variables: [{ id: 'v1', name: 'token', value: 'abc', type: 'string' }],
      })
      mockUpdateTest.mockResolvedValueOnce({ id: 'test-42' })
      const params = createParams({ pendingEditTestId: 'test-99' })
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      await act(async () => { await result.current.handleSwitchTestSave() })

      expect(params.setIsDirectSaving).toHaveBeenCalledWith(true)
      expect(mockUpdateTest).toHaveBeenCalledWith('test-42', expect.objectContaining({
        name: 'Old Test',
        variables: buildVariablesPayload(state.variables as Parameters<typeof buildVariablesPayload>[0]),
      }), getSessionId())
      expect(state.markSaved).toHaveBeenCalledOnce()
      expect(params.loadTest).toHaveBeenCalledWith('test-99')
      expect(params.setIsDirectSaving).toHaveBeenCalledWith(false)
      expect(result.current.showSwitchTestDialog).toBe(false)
    })

    it('leaves the saved test for a blank canvas when nothing is waiting to open', async () => {
      const state = setupStore({
        editingTestId: 'test-42',
        editingTestName: 'Old Test',
        isDirty: true,
      })
      mockUpdateTest.mockResolvedValueOnce({ id: 'test-42' })
      const params = createParams({ pendingEditTestId: null })
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      await act(async () => { await result.current.handleSwitchTestSave() })

      expect(mockUpdateTest).toHaveBeenCalledOnce()
      expect(state.markSaved).toHaveBeenCalledOnce()
      expect(state.reset).toHaveBeenCalledOnce()
      expect(state.requestFitView).toHaveBeenCalledWith({ padding: 0.2, duration: 0 })
      expect(params.loadTest).not.toHaveBeenCalled()
      expect(result.current.showSwitchTestDialog).toBe(false)
    })

    it('keeps the test on the canvas when the save fails with nothing waiting to open', async () => {
      const state = setupStore({
        editingTestId: 'test-42',
        editingTestName: 'Old Test',
        isDirty: true,
      })
      const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      mockUpdateTest.mockRejectedValueOnce(new Error('save failed'))
      const params = createParams({ pendingEditTestId: null })
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      await act(async () => { await result.current.handleSwitchTestSave() })

      expect(state.reset).not.toHaveBeenCalled()
      expect(consoleSpy).toHaveBeenCalledExactlyOnceWith(
        'Direct save failed:',
        expect.objectContaining({ message: 'save failed' })
      )
      consoleSpy.mockRestore()
    })

    it('reports a save error during switch, after the dialog has closed', async () => {
      setupStore({
        editingTestId: 'test-42',
        editingTestName: 'Old Test',
      })
      const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      mockUpdateTest.mockRejectedValueOnce(new Error('save failed'))
      const params = createParams({ pendingEditTestId: 'test-99' })
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      await act(async () => { await result.current.handleSwitchTestSave() })

      expect(mockToastError).toHaveBeenCalledWith('save failed', 'Save Failed')
      expect(consoleSpy).toHaveBeenCalledWith('Direct save failed:', expect.any(Error))
      expect(params.setIsDirectSaving).toHaveBeenCalledWith(false)
      // The switch does not happen: the unsaved work is still on the canvas.
      expect(params.loadTest).not.toHaveBeenCalled()
      consoleSpy.mockRestore()
    })

    it('opens the validation dialog when a switch save is rejected with details', async () => {
      setupStore({
        editingTestId: 'test-42',
        editingTestName: 'Old Test',
      })
      mockUpdateTest.mockRejectedValueOnce({
        status: 422,
        details: [{ path: 'nodes.0', node_id: 'n1', code: 'MISSING_PARAM', message: 'Missing param' }],
      })
      const params = createParams({ pendingEditTestId: 'test-99' })
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      await act(async () => { await result.current.handleSwitchTestSave() })

      expect(params.setValidationErrors).toHaveBeenCalledWith([
        expect.objectContaining({ code: 'MISSING_PARAM', node_id: 'n1' }),
      ])
      expect(params.setShowValidationErrorDialog).toHaveBeenCalledWith(true)
      expect(params.loadTest).not.toHaveBeenCalled()
    })
  })

  describe('handleSwitchTestDiscard', () => {
    it('clears state and loads pending test', () => {
      setupStore()
      const params = createParams({ pendingEditTestId: 'test-99' })
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      act(() => { result.current.handleSwitchTestDiscard() })

      expect(result.current.showSwitchTestDialog).toBe(false)
      expect(params.clearDraft).toHaveBeenCalledOnce()
      expect(params.resetWorkbenchRun).toHaveBeenCalledOnce()
      expect(params.setPendingEditTestId).toHaveBeenCalledWith(null)
      expect(params.loadTest).toHaveBeenCalledWith('test-99')
    })

    it('does not load test when no pending id', () => {
      setupStore()
      const params = createParams({ pendingEditTestId: null })
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      act(() => { result.current.handleSwitchTestDiscard() })

      expect(params.loadTest).not.toHaveBeenCalled()
    })

    it('brings up the blank canvas when nothing is waiting to open', () => {
      const state = setupStore({ isDirty: true })
      const params = createParams({ pendingEditTestId: null })
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      act(() => { result.current.handleSwitchTestDiscard() })

      expect(state.reset).toHaveBeenCalledOnce()
      expect(state.requestFitView).toHaveBeenCalledWith({ padding: 0.2, duration: 0 })
    })

    it('leaves the fit to the test that opens next', () => {
      const state = setupStore({ isDirty: true })
      const params = createParams({ pendingEditTestId: 'test-99' })
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      act(() => { result.current.handleSwitchTestDiscard() })

      expect(params.loadTest).toHaveBeenCalledWith('test-99')
      expect(state.requestFitView).not.toHaveBeenCalled()
    })

    describe('the stored draft of the open Test (REQ-5.2.1.22)', () => {
      const DRAFT_KEY = 'wave-workbench-draft:test-1'
      const DRAFT = JSON.stringify({ testId: 'test-1', isDirty: true, nodes: [], edges: [] })

      beforeEach(() => {
        localStorage.setItem(DRAFT_KEY, DRAFT)
      })

      it('goes when unsaved changes are discarded', () => {
        const { result, params } = renderCloseHook(
          { pendingEditTestId: 'test-99' },
          { editingTestId: 'test-1', editingTestName: 'My Test', isDirty: true },
        )
        expect(localStorage.getItem(DRAFT_KEY)).toBe(DRAFT)

        act(() => { result.current.handleSwitchTestDiscard() })

        expect(localStorage.getItem(DRAFT_KEY)).toBeNull()
        expect(params.loadTest).toHaveBeenCalledWith('test-99')
      })

      it('stays when only a run is reset on a canvas with no unsaved changes, as after a page load', () => {
        const { result, params } = renderCloseHook(
          { pendingEditTestId: 'test-99', executionActive: true },
          { editingTestId: 'test-1', editingTestName: 'My Test', isDirty: false },
        )

        act(() => { result.current.handleSwitchTestDiscard() })

        expect(params.loadTest).toHaveBeenCalledWith('test-99')
        expect(localStorage.getItem(DRAFT_KEY)).toBe(DRAFT)
      })
    })
  })

  describe('handleViewPendingWorkflow', () => {
    it('closes dialog and navigates to workbench', () => {
      setupStore()
      const params = createParams()
      const { result } = renderHook(() => useTestClose(params), { wrapper })

      act(() => { result.current.handleViewPendingWorkflow() })

      expect(result.current.showSwitchTestDialog).toBe(false)
      expect(params.setPendingEditTestId).toHaveBeenCalledWith(null)
      expect(mockNavigate).toHaveBeenCalledWith('/workbench')
    })

    it('keeps the Function view address when the pending workflow is viewed', () => {
      const { result, params } = renderCloseHook(
        {},
        { functionViewMode: { functionId: 'fn-1', version: '1.2.0', editable: false } }
      )

      act(() => { result.current.handleViewPendingWorkflow() })

      expect(mockNavigate).toHaveBeenCalledExactlyOnceWith('/workbench?viewFunction=fn-1&version=1.2.0')
      expect(params.setPendingEditTestId).toHaveBeenCalledWith(null)
    })
  })

  describe('dialog state setters', () => {
    it('can toggle close confirm dialog', () => {
      const { result } = renderCloseHook()

      act(() => { result.current.setShowCloseConfirmDialog(true) })
      expect(result.current.showCloseConfirmDialog).toBe(true)

      act(() => { result.current.setShowCloseConfirmDialog(false) })
      expect(result.current.showCloseConfirmDialog).toBe(false)
    })

    it('can toggle switch test dialog', () => {
      const { result } = renderCloseHook()

      act(() => { result.current.setShowSwitchTestDialog(true) })
      expect(result.current.showSwitchTestDialog).toBe(true)

      act(() => { result.current.setShowSwitchTestDialog(false) })
      expect(result.current.showSwitchTestDialog).toBe(false)
    })
  })
})

describe('useTestClose - Save and Close names this tab, so a draft it continues keeps the secrets the server holds for it', () => {
  it('sends the tab id with the save', async () => {
    vi.clearAllMocks()
    setupStore({ editingTestId: 'test-42', editingTestName: 'My Test' })
    mockUpdateTest.mockResolvedValueOnce({ id: 'test-42' })
    const { result } = renderHook(() => useTestClose(createParams()), { wrapper })

    await act(async () => { await result.current.handleSaveAndClose() })

    expect(mockUpdateTest).toHaveBeenCalledWith('test-42', expect.anything(), getSessionId())
  })
})

describe('useTestClose - a Function opened on its own closes like a Test (VIEW-10)', () => {
  const VIEW = { functionId: 'fn-1', version: '1.0.0', editable: true }
  const view = { functionViewMode: VIEW, drillPath: [{ nodeId: 'view-root' }] }
  // A close of its own for Functions is never taken.
  const ownClose = vi.fn()
  const viewParams = (executionActive = false) => ({ ...createParams({ executionActive }), closeFunctionView: ownClose })

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('closes at once in edit mode while nothing changed', () => {
    const state = setupStore({ ...view, hasEditModeNodes: () => true, reset: vi.fn() })
    const params = viewParams()
    const { result } = renderHook(() => useTestClose(params), { wrapper })
    act(() => result.current.handleClose())
    expect(state.reset).toHaveBeenCalledOnce()
    expect(params.resetWorkbenchRun).toHaveBeenCalledOnce()
    expect(result.current.showCloseConfirmDialog).toBe(false)
    expect(result.current.showEditModeNag).toBe(false)
    expect(mockNavigate).toHaveBeenCalledWith('/workbench')
  })

  it.each([
    ['unpublished changes', { isDirty: true }, false],
    ['changes in an open settings window', { dirtyConfigNodeIds: ['block-1'] }, false],
    ['a finished run', {}, true],
  ])('asks first with %s', (_state, changes, executionActive) => {
    setupStore({ ...view, ...changes, reset: vi.fn() })
    const params = viewParams(executionActive)
    const { result } = renderHook(() => useTestClose(params), { wrapper })
    act(() => result.current.handleClose())
    expect(result.current.showCloseConfirmDialog).toBe(true)
    expect(ownClose).not.toHaveBeenCalled()
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('opens the publish window first and keeps the Function until it is published', async () => {
    const state = setupStore({ ...view, isDirty: true, reset: vi.fn(), openPublishEditModeDialog: vi.fn() })
    const params = createParams()
    const { result } = renderHook(() => useTestClose(params), { wrapper })
    await act(async () => result.current.handleSaveAndClose())
    expect(state.openPublishEditModeDialog).toHaveBeenCalledWith('view-root')
    expect(params.setShowSaveDialog).not.toHaveBeenCalled()
    expect(state.reset).not.toHaveBeenCalled()
  })

  it('leaves the address of the Function when the changes are discarded', () => {
    const { result, params } = renderCloseHook({}, { ...view, isDirty: true, reset: vi.fn() })
    act(() => result.current.handleDiscardAndClose())
    expect(params.resetWorkbenchRun).toHaveBeenCalledOnce()
    expect(mockNavigate).toHaveBeenCalledWith('/workbench')
  })
  it('drops the changes and keeps the Function open on Discard and Stay', async () => {
    const { result, params } = renderCloseHook({}, { ...view, isDirty: true })
    act(() => result.current.handleClose())
    expect(result.current.showCloseConfirmDialog).toBe(true)
    await act(async () => result.current.handleDiscardAndStay())
    expect(result.current.showCloseConfirmDialog).toBe(false)
    expect(storeFns.revertFunctionView).toHaveBeenCalledOnce()
    expect(params.loadTest).not.toHaveBeenCalled()
  })

  it('leaves neither the canvas nor the address of the Function on Discard and Stay', async () => {
    const { result, params } = renderCloseHook({}, { ...view, isDirty: true })
    act(() => result.current.handleClose())
    await act(async () => result.current.handleDiscardAndStay())
    expect(storeFns.revertFunctionView).toHaveBeenCalledOnce()
    expect(storeFns.reset).not.toHaveBeenCalled()
    expect(params.resetWorkbenchRun).not.toHaveBeenCalled()
    expect(mockNavigate).not.toHaveBeenCalled()
  })
})
