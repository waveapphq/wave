/**
 * Tests for useTestLifecycle hook
 *
 * Verifies test lifecycle orchestration: draft persistence, URL-driven test
 * loading (?editTest, ?newTest), session recovery, pending test switching,
 * and auto-save behavior.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  useTestLifecycle,
  toNamespaceEntries,
} from '@/features/workbench/live/use-test-lifecycle'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { usePageBlockStore } from '@/stores/page-block-store'
import { SAVE_RESYNC_OWNER } from '@/features/workbench/live/save-utils'
import { fetchSystemVariables } from '@/features/settings/api/global-variables/crud'
import { fetchTest } from '@/features/tests/api/crud'
import { convertSystemVariables } from '@/features/workbench/live/variable-helpers'
import { useDeletedTestStore } from '@/features/workbench/stores/deleted-test-store'
import { useWorkbenchSessionStore } from '@/features/workbench/stores/workbench-session-store'
import { createSimpleRouterWrapper } from '../../../utils/router-test-utils'

// ---------------------------------------------------------------------------
// Mock: workflow store
// ---------------------------------------------------------------------------
vi.mock('@/features/workbench/stores/workflow-store')

// ---------------------------------------------------------------------------
// Mock: useDraftPersistence
// ---------------------------------------------------------------------------
const mockSaveDraft = vi.fn()
const mockClearDraft = vi.fn()
const mockClearTestDraft = vi.fn()
let mockDraft: Record<string, unknown> | null = null
let mockTestDrafts: Record<string, { isDirty: boolean }> = {}

vi.mock('@/features/workbench/hooks/use-draft-persistence', () => ({
  clearTestDraft: (testId: string) => mockClearTestDraft(testId),
  readTestDraft: (testId: string) => mockTestDrafts[testId] ?? null,
  useDraftPersistence: () => ({
    draft: mockDraft,
    saveDraft: mockSaveDraft,
    clearDraft: mockClearDraft,
    hasDraft: mockDraft !== null,
  }),
}))

// ---------------------------------------------------------------------------
// Mock: useLoadTest
// ---------------------------------------------------------------------------
const mockLoadTest = vi.fn().mockResolvedValue(undefined)
let mockIsLoadingTest = false

// The real reconcileOutputBindingVariables is kept: the restore path calls it.
vi.mock('@/features/workbench/live/use-load-test', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/workbench/live/use-load-test')>()),
  useLoadTest: () => ({
    isLoadingTest: mockIsLoadingTest,
    loadTest: mockLoadTest,
  }),
}))

// ---------------------------------------------------------------------------
// Mock: variable-helpers
// ---------------------------------------------------------------------------
vi.mock('@/features/workbench/live/variable-helpers', () => ({
  convertSystemVariables: vi.fn().mockReturnValue([]),
}))

// ---------------------------------------------------------------------------
// Mock: @/features/settings/api/global-variables
// ---------------------------------------------------------------------------
vi.mock('@/features/settings/api/global-variables/crud', () => ({
  fetchSystemVariables: vi.fn().mockResolvedValue({}),
}))

vi.mock('@/features/tests/api/crud', () => ({
  fetchTest: vi.fn(),
}))

// ---------------------------------------------------------------------------
// Store helpers
// ---------------------------------------------------------------------------
const storeFns = {
  isDirty: false,
  dirtyConfigNodeIds: [] as string[],
  nodes: [] as Array<{ id: string; data: Record<string, unknown> }>,
  edges: [] as Array<{ id: string; source: string; target: string }>,
  viewport: { x: 0, y: 0, zoom: 1 },
  isCanvasReady: false,
  fitViewRequested: false,
  reset: vi.fn(),
  setNodes: vi.fn(),
  setEdges: vi.fn(),
  requestFitView: vi.fn(),
  rememberView: vi.fn(),
  editingTestId: null as string | null,
  setVariables: vi.fn(),
  addVariable: vi.fn(),
  setNamespaceVariables: vi.fn(),
  variables: [] as Array<{ id: string; name: string; value: unknown; type: string; scope: string }>,
  functionViewMode: null as { functionId: string; version: string; editable: boolean } | null,
}

const OPEN_VIEW = { functionId: 'fn-outer', version: '1.0.0', editable: false }
const VIEW_ROOT = [{ id: 'view-shared-root', data: { label: 'Outer', editMode: true } }]

// Also mock getState for effects that access store directly
const mockGetState = vi.fn(() => ({
  variables: storeFns.variables,
  nodes: storeFns.nodes,
  fitViewRequested: storeFns.fitViewRequested,
}))

function setupStore(overrides: Partial<typeof storeFns> = {}) {
  const state = { ...storeFns, ...overrides }
  vi.mocked(useWorkflowStore).mockImplementation((selector: unknown) => {
    return (selector as (s: typeof state) => unknown)(state)
  })
  // Mock the static getState method
  ;(useWorkflowStore as unknown as { getState: typeof mockGetState }).getState = mockGetState
  return state
}

/** A Local Function whose body holds one secret variable. */
function functionWithLocal(variable: Record<string, unknown>) {
  return {
    id: 'fn-1',
    type: 'workflowNode',
    position: { x: 0, y: 0 },
    data: {
      label: 'Login',
      nodeType: 'function',
      elementType: 'function',
      functionLifecycle: 'local',
      localDefinition: { workflow: { nodes: [], edges: [] }, inputs: [], outputs: [], variables: [variable] },
    },
  }
}

const CANVAS_LOCAL = { id: 'var-token-1', name: 'token', type: 'string', value: 'typed-value', isSecret: true }
const DRAFT_LOCAL = { id: 'var-token-1', name: 'token', type: 'string', value: 'typed-value', secret: true }

// ---------------------------------------------------------------------------
// Params helpers
// ---------------------------------------------------------------------------
function defaultParams() {
  return {
    setValidationErrors: vi.fn(),
    setValidationFatal: vi.fn(),
    setValidationMode: vi.fn(),
    setShowValidationErrorDialog: vi.fn(),
    workbenchStatus: 'idle',
    isSessionRecoveryComplete: true,
    recoveredTestId: null as string | null,
    setShowSwitchTestDialog: vi.fn(),
    setIsNewTestMode: vi.fn(),
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('useTestLifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // afterEach restores every mock, so the promise loadTest returns is re-armed here.
    mockLoadTest.mockResolvedValue(undefined)
    mockDraft = null
    mockTestDrafts = {}
    mockIsLoadingTest = false
    storeFns.isDirty = false
    storeFns.dirtyConfigNodeIds = []
    storeFns.nodes = []
    storeFns.edges = []
    storeFns.viewport = { x: 0, y: 0, zoom: 1 }
    storeFns.fitViewRequested = false
    storeFns.editingTestId = null
    storeFns.variables = []
    storeFns.functionViewMode = null
    storeFns.reset = vi.fn()
    storeFns.setNodes = vi.fn()
    storeFns.setEdges = vi.fn()
    storeFns.requestFitView = vi.fn()
    storeFns.rememberView = vi.fn()
    storeFns.setVariables = vi.fn()
    storeFns.addVariable = vi.fn()
    storeFns.setNamespaceVariables = vi.fn()
    usePageBlockStore.setState({ block: null, retrying: false, retiredOwners: new Set() })
    vi.mocked(fetchSystemVariables).mockResolvedValue({})
    vi.mocked(convertSystemVariables).mockReturnValue([])
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('initial state', () => {
    it('returns correct initial values', () => {
      setupStore()
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      const params = defaultParams()
      const { result } = renderHook(() => useTestLifecycle(params), { wrapper })

      expect(result.current.draft).toBeNull()
      expect(typeof result.current.saveDraft).toBe('function')
      expect(typeof result.current.clearDraft).toBe('function')
      expect(result.current.isLoadingTest).toBe(false)
      expect(result.current.pendingEditTestId).toBeNull()
      expect(typeof result.current.setPendingEditTestId).toBe('function')
      expect(typeof result.current.loadTest).toBe('function')
    })
  })

  describe('draft restoration', () => {
    it('restores draft nodes and edges on mount when draft exists', () => {
      mockDraft = {
        nodes: [{ id: 'n1', type: 'workflowNode', position: { x: 10, y: 20 }, data: { label: 'A' } }],
        edges: [{ id: 'e1', source: 'n1', target: 'n2' }],
        viewport: { x: 50, y: 50, zoom: 1.5 },
        testId: null,
        testName: null,
        isDirty: true,
        variables: [],
      }
      setupStore()
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      const params = defaultParams()
      renderHook(() => useTestLifecycle(params), { wrapper })

      expect(storeFns.setNodes).toHaveBeenCalled()
      expect(storeFns.setEdges).toHaveBeenCalled()
      expect(storeFns.rememberView).toHaveBeenCalledWith({ x: 50, y: 50, zoom: 1.5 })
      expect(storeFns.requestFitView).toHaveBeenCalledWith({ padding: 0.2, duration: 0 })
      expect(storeFns.rememberView.mock.invocationCallOrder[0]).toBeLessThan(
        storeFns.requestFitView.mock.invocationCallOrder[0],
      )
    })

    it('fits a restored draft that stored no view', () => {
      mockDraft = {
        nodes: [{ id: 'n1', type: 'workflowNode', position: { x: 10, y: 20 }, data: { label: 'A' } }],
        edges: [],
        testId: null,
        testName: null,
        isDirty: true,
        variables: [],
      }
      setupStore()
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      renderHook(() => useTestLifecycle(defaultParams()), { wrapper })

      expect(storeFns.setNodes).toHaveBeenCalled()
      expect(storeFns.rememberView).not.toHaveBeenCalled()
      expect(storeFns.requestFitView).toHaveBeenCalledWith({ padding: 0.2, duration: 0 })
    })

    it('waits for session recovery before it restores the draft', () => {
      mockDraft = {
        nodes: [{ id: 'n1', type: 'workflowNode', position: { x: 10, y: 20 }, data: { label: 'A' } }],
        edges: [],
        viewport: { x: 50, y: 50, zoom: 1.5 },
        testId: null,
        testName: null,
        isDirty: true,
        variables: [],
      }
      setupStore()
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      const { rerender } = renderHook(
        ({ isSessionRecoveryComplete }) => useTestLifecycle({ ...defaultParams(), isSessionRecoveryComplete }),
        { wrapper, initialProps: { isSessionRecoveryComplete: false } },
      )
      expect(mockLoadTest).not.toHaveBeenCalled()

      expect(storeFns.setNodes).not.toHaveBeenCalled()
      expect(storeFns.requestFitView).not.toHaveBeenCalled()

      rerender({ isSessionRecoveryComplete: true })

      expect(storeFns.setNodes).toHaveBeenCalled()
      expect(storeFns.requestFitView).toHaveBeenCalledWith({ padding: 0.2, duration: 0 })
    })

    it('restores draft variables on mount', () => {
      const vars = [{ id: 'v1', name: 'host', value: 'localhost', type: 'string' }]
      mockDraft = {
        nodes: [{ id: 'n1', type: 'workflowNode', position: { x: 0, y: 0 }, data: {} }],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        testId: null,
        testName: null,
        isDirty: false,
        variables: vars,
      }
      setupStore()
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      const params = defaultParams()
      renderHook(() => useTestLifecycle(params), { wrapper })

      expect(storeFns.setVariables).toHaveBeenCalledWith(vars)
    })

    it("puts a Function's local variables back with the ids the draft holds (REQ-5.2.7.16)", () => {
      mockDraft = {
        nodes: [functionWithLocal(DRAFT_LOCAL)],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        testId: null,
        testName: null,
        isDirty: true,
        variables: [],
      }
      setupStore()
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      renderHook(() => useTestLifecycle(defaultParams()), { wrapper })

      expect(storeFns.setNodes).toHaveBeenCalledExactlyOnceWith([functionWithLocal(CANVAS_LOCAL)])
    })

    // A draft stores the variable types its Blocks declared when it was written,
    // so a Block whose output type changed since leaves the bound variable stale
    // and the config panel shows a misconfiguration badge that never clears.
    it('repairs a bound variable whose Block output type changed since the draft was written', () => {
      const draftNodes = [
        {
          id: 'n-apply',
          type: 'workflowNode',
          position: { x: 0, y: 0 },
          data: {
            elementType: 'k8s-apply',
            version: '1.0.0',
            config: { outputBindings: { summary: 'apply_summary' } },
          },
        },
      ]
      mockDraft = {
        nodes: draftNodes,
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        testId: null,
        testName: null,
        isDirty: true,
        variables: [
          { id: 'v-summary', name: 'apply_summary', value: null, type: 'array', scope: 'test' },
        ],
      }
      // Honor the real store contract: each setter replaces the whole collection,
      // so the repair pass reads back what restore just wrote.
      const setNodes = vi.fn((next: unknown) => {
        storeFns.nodes = next as typeof storeFns.nodes
      })
      const setVariables = vi.fn((next: unknown) => {
        storeFns.variables = next as typeof storeFns.variables
      })
      setupStore({ setNodes, setVariables })
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      const params = defaultParams()
      renderHook(() => useTestLifecycle(params), { wrapper })

      // The Block declares `summary` as a table, so the restored variable is
      // retyped instead of staying on the draft's stale `array`.
      expect(storeFns.variables).toEqual([
        { id: 'v-summary', name: 'apply_summary', value: null, type: 'table', scope: 'test' },
      ])
      // A repair the user did not make must not mark the canvas dirty.
      expect(setVariables).toHaveBeenLastCalledWith(
        [{ id: 'v-summary', name: 'apply_summary', value: null, type: 'table', scope: 'test' }],
        { skipDirty: true },
      )
    })

    // The guard ref is per-mount but the workflow store is module-scoped and
    // survives, so a remount (leaving the workbench and coming back, or the
    // connection monitor re-keying the route boundary) restores a draft over a
    // store that already holds those variables. An appending setter throws
    // "already exists in this scope" from inside a passive effect, which takes
    // down the whole tree and leaves Retry re-crashing on the same store.
    it('restores over a store that already holds the draft variables without throwing', () => {
      const vars = [{ id: 'v1', name: 'm1', value: 'x', type: 'string' }]
      mockDraft = {
        nodes: [],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        testId: null,
        testName: null,
        isDirty: true,
        variables: vars,
      }
      // Mirrors the real store contract: appending a name already in scope throws.
      const addVariable = vi.fn((v: { name: string }) => {
        throw new Error(`Name "${v.name}" already exists in this scope`)
      })
      setupStore({
        addVariable,
        variables: vars as typeof storeFns.variables,
      })
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      const params = defaultParams()

      expect(() => renderHook(() => useTestLifecycle(params), { wrapper })).not.toThrow()
      expect(addVariable).not.toHaveBeenCalled()
      expect(storeFns.setVariables).toHaveBeenCalledWith(vars)
    })

    // The restore effect re-fires on `draft` changes from the auto-save effect. It marks
    // its ref true on first run regardless of draft availability, so already-stored
    // variables are never duplicated via addVariable.
    it('does not re-restore variables when draft updates after initial null mount', async () => {
      mockDraft = null
      setupStore()
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      const params = defaultParams()
      const { rerender } = renderHook(() => useTestLifecycle(params), { wrapper })

      expect(storeFns.setVariables).not.toHaveBeenCalled()

      // Simulate the auto-save effect populating the draft: a user creating a variable
      // triggers saveDraft, which updates `draft`, which re-fires the restore effect.
      mockDraft = {
        nodes: [],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        testId: null,
        testName: null,
        isDirty: true,
        variables: [{ id: 'v-pre-existing', name: 'x', value: 1, type: 'integer' }],
      }
      rerender()

      // Restore must NOT run again: it would clobber live edits with the
      // snapshot the auto-save effect just wrote.
      expect(storeFns.setVariables).not.toHaveBeenCalled()
    })

    // A mirroring tab shows another holder's canvas live. Restoring this tab's
    // own draft over it replaces the holder's nodes, edges and variables with
    // work that is not on screen.
    it('does not restore its own draft over a mirrored canvas', () => {
      const holderNodes = [{ id: 'holder-n1', data: { label: 'Holder step' } }]
      const holderEdges = [{ id: 'holder-e1', source: 'holder-n1', target: 'holder-n2' }]
      const holderVars = [
        { id: 'hv1', name: 'holderVar', value: 'holder', type: 'string', scope: 'test' },
      ]
      const mirrored = {
        nodes: holderNodes as typeof storeFns.nodes,
        edges: holderEdges as typeof storeFns.edges,
        variables: holderVars as typeof storeFns.variables,
      }
      // Honor the real store contract: each setter replaces the whole collection.
      const setNodes = vi.fn((next: unknown) => {
        mirrored.nodes = next as typeof storeFns.nodes
      })
      const setEdges = vi.fn((next: unknown) => {
        mirrored.edges = next as typeof storeFns.edges
      })
      const setVariables = vi.fn((next: unknown) => {
        mirrored.variables = next as typeof storeFns.variables
      })

      mockDraft = {
        nodes: [{ id: 'mine-n1', type: 'workflowNode', position: { x: 0, y: 0 }, data: {} }],
        edges: [{ id: 'mine-e1', source: 'mine-n1', target: 'mine-n2' }],
        viewport: { x: 0, y: 0, zoom: 1 },
        testId: null,
        testName: null,
        isDirty: true,
        variables: [{ id: 'mv1', name: 'myVar', value: 'mine', type: 'string' }],
      }
      setupStore({
        nodes: mirrored.nodes,
        edges: mirrored.edges,
        variables: mirrored.variables,
        setNodes,
        setEdges,
        setVariables,
      })
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      const params = { ...defaultParams(), isMirroring: true }
      renderHook(() => useTestLifecycle(params), { wrapper })

      expect(setNodes).not.toHaveBeenCalled()
      expect(setEdges).not.toHaveBeenCalled()
      expect(setVariables).not.toHaveBeenCalled()
      // The holder's canvas is still what this tab shows.
      expect(mirrored.nodes).toEqual(holderNodes)
      expect(mirrored.edges).toEqual(holderEdges)
      expect(mirrored.variables).toEqual(holderVars)
      // This tab's own draft is left alone, ready for when it stops mirroring.
      expect(mockClearDraft).not.toHaveBeenCalled()
    })

    it('shows switch dialog when editTest param arrives with dirty draft', () => {
      mockDraft = {
        nodes: [{ id: 'n1', type: 'workflowNode', position: { x: 0, y: 0 }, data: {} }],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        testId: null,
        testName: null,
        isDirty: true,
        variables: [],
      }
      setupStore()
      const wrapper = createSimpleRouterWrapper(['/workbench?editTest=test-42'])
      const params = defaultParams()
      renderHook(() => useTestLifecycle(params), { wrapper })

      // editTest with a dirty draft triggers the switch dialog
      expect(params.setShowSwitchTestDialog).toHaveBeenCalledWith(true)
    })
  })

  describe('?newTest handling', () => {
    it('resets canvas, clears draft, and opens save dialog for ?newTest=true', () => {
      setupStore()
      const wrapper = createSimpleRouterWrapper(['/workbench?newTest=true'])
      const params = defaultParams()
      renderHook(() => useTestLifecycle(params), { wrapper })

      expect(storeFns.reset).toHaveBeenCalled()
      expect(mockClearDraft).toHaveBeenCalled()
      expect(storeFns.requestFitView).toHaveBeenCalledWith({ padding: 0.2, duration: 0 })
      expect(params.setIsNewTestMode).toHaveBeenCalledWith(true)
    })

    function renderNewTest(params: ReturnType<typeof defaultParams> & { isMirroring?: boolean }) {
      const wrapper = createSimpleRouterWrapper(['/workbench?newTest=true'])
      return renderHook(() => ({ lifecycle: useTestLifecycle(params), location: useLocation() }), { wrapper })
    }

    function expectAskedAndKept(
      params: ReturnType<typeof defaultParams>,
      view: ReturnType<typeof renderNewTest>,
    ): void {
      expect(params.setShowSwitchTestDialog).toHaveBeenCalledOnce()
      expect(params.setShowSwitchTestDialog).toHaveBeenCalledWith(true)
      expect(view.result.current.lifecycle.pendingEditTestId).toBeNull()
      expect(storeFns.reset).not.toHaveBeenCalled()
      expect(mockClearDraft).not.toHaveBeenCalled()
      expect(params.setIsNewTestMode).not.toHaveBeenCalled()
      // The request is used up, so Keep Editing or a later save never starts a new test by surprise.
      expect(view.result.current.location.search).toBe('')
    }

    it('asks first over a library View that holds an edit-mode draft, and keeps the View', () => {
      setupStore({ isDirty: true, functionViewMode: OPEN_VIEW, nodes: VIEW_ROOT })
      const params = defaultParams()
      const view = renderNewTest(params)

      expectAskedAndKept(params, view)
    })

    it('asks first over a dirty test, and keeps it', () => {
      setupStore({ isDirty: true, editingTestId: 'test-42', nodes: [{ id: 'n1', data: {} }] })
      const params = defaultParams()
      const view = renderNewTest(params)

      expectAskedAndKept(params, view)
    })

    it('asks first when a config sheet holds unsaved edits', () => {
      setupStore({ dirtyConfigNodeIds: ['n1'] })
      const params = defaultParams()
      const view = renderNewTest(params)

      expectAskedAndKept(params, view)
    })

    it('asks first while a run is on the canvas', () => {
      setupStore()
      const params = { ...defaultParams(), workbenchStatus: 'paused' }
      const view = renderNewTest(params)

      expectAskedAndKept(params, view)
    })

    it('starts the new test at once in a mirroring tab, which holds no work of its own', () => {
      setupStore({ isDirty: true })
      const params = { ...defaultParams(), isMirroring: true }
      renderNewTest(params)

      expect(params.setShowSwitchTestDialog).not.toHaveBeenCalled()
      expect(storeFns.reset).toHaveBeenCalledOnce()
      expect(params.setIsNewTestMode).toHaveBeenCalledWith(true)
    })

    const SAVED_DRAFT = {
      nodes: [{ id: 'draft-node', type: 'workflowNode', position: { x: 0, y: 0 }, data: {} }],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      testId: null,
      testName: null,
      isDirty: true,
      variables: [{ id: 'draft-var', name: 'draftVar', value: 'draft', type: 'string' }],
    }

    it('never restores the saved draft over the new test', () => {
      mockDraft = SAVED_DRAFT
      setupStore()
      const params = defaultParams()
      const view = renderNewTest(params)

      expect(storeFns.reset).toHaveBeenCalledOnce()
      expect(view.result.current.location.search).toBe('')
      expect(storeFns.setNodes).not.toHaveBeenCalled()
      expect(storeFns.setVariables).not.toHaveBeenCalled()
    })

    it('never reopens the test that was open before the page load', () => {
      setupStore({ editingTestId: 'old-test-id', nodes: [] })
      const params = defaultParams()
      const view = renderNewTest(params)

      expect(storeFns.reset).toHaveBeenCalledOnce()
      expect(view.result.current.location.search).toBe('')
      expect(mockLoadTest).not.toHaveBeenCalled()
    })

    it('asks first over unsaved draft work, and still restores the draft behind the dialog', () => {
      mockDraft = SAVED_DRAFT
      setupStore({ isDirty: true })
      const params = defaultParams()
      const view = renderNewTest(params)

      expectAskedAndKept(params, view)
      expect(storeFns.setNodes).toHaveBeenCalledOnce()
      expect(storeFns.setVariables).toHaveBeenCalledWith(SAVED_DRAFT.variables)
    })
  })

  describe('library View open on a plain /workbench', () => {
    const TEST_DRAFT = {
      nodes: [{ id: 'draft-marker', type: 'workflowNode', position: { x: 0, y: 0 }, data: { label: 'Draft' } }],
      edges: [{ id: 'e1', source: 'start-node', target: 'draft-marker' }],
      viewport: { x: 0, y: 0, zoom: 1 },
      testId: null,
      testName: null,
      isDirty: true,
      variables: [{ id: 'v1', name: 'draftVar', value: 1, type: 'integer' }],
    }

    it('never auto-saves the View as a Test draft', () => {
      setupStore({ functionViewMode: OPEN_VIEW, nodes: VIEW_ROOT, isDirty: true })
      renderHook(() => useTestLifecycle(defaultParams()), { wrapper: createSimpleRouterWrapper(['/workbench']) })

      expect(mockSaveDraft).not.toHaveBeenCalled()
    })

    it('never restores a Test draft over the View', () => {
      mockDraft = TEST_DRAFT
      setupStore({ functionViewMode: OPEN_VIEW, nodes: VIEW_ROOT, isDirty: true })
      renderHook(() => useTestLifecycle(defaultParams()), { wrapper: createSimpleRouterWrapper(['/workbench']) })

      expect(storeFns.setNodes).not.toHaveBeenCalled()
      expect(storeFns.setEdges).not.toHaveBeenCalled()
      expect(storeFns.setVariables).not.toHaveBeenCalled()
    })

    it('leaves the View where it was instead of refitting it', () => {
      setupStore({ functionViewMode: OPEN_VIEW, nodes: VIEW_ROOT })
      renderHook(() => useTestLifecycle(defaultParams()), { wrapper: createSimpleRouterWrapper(['/workbench']) })

      expect(storeFns.requestFitView).not.toHaveBeenCalled()
    })
  })

  describe('?editTest handling', () => {
    it('loads test directly when canvas is clean', () => {
      setupStore({ isDirty: false })
      const wrapper = createSimpleRouterWrapper(['/workbench?editTest=test-42'])
      const params = defaultParams()
      renderHook(() => useTestLifecycle(params), { wrapper })

      expect(mockLoadTest).toHaveBeenCalledWith('test-42')
    })

    it('shows switch dialog when canvas is dirty', () => {
      setupStore({ isDirty: true })
      const wrapper = createSimpleRouterWrapper(['/workbench?editTest=test-42'])
      const params = defaultParams()
      renderHook(() => useTestLifecycle(params), { wrapper })

      expect(params.setShowSwitchTestDialog).toHaveBeenCalledWith(true)
    })

    it('shows switch dialog when workbench is not idle', () => {
      setupStore({ isDirty: false })
      const wrapper = createSimpleRouterWrapper(['/workbench?editTest=test-42'])
      const params = { ...defaultParams(), workbenchStatus: 'running' }
      renderHook(() => useTestLifecycle(params), { wrapper })

      expect(params.setShowSwitchTestDialog).toHaveBeenCalledWith(true)
    })

    it.each(['running', 'paused', 'passed'])('opens the Test of the run the session holds with no question, and keeps the run: %s', (status) => {
      setupStore({ isDirty: false })
      const wrapper = createSimpleRouterWrapper(['/workbench?editTest=test-42'])
      const onCanvasLeft = vi.fn()
      const params = { ...defaultParams(), workbenchStatus: status, recoveredTestId: 'test-42', onCanvasLeft }
      renderHook(() => useTestLifecycle(params), { wrapper })

      expect(mockLoadTest).toHaveBeenCalledWith('test-42')
      expect(params.setShowSwitchTestDialog).not.toHaveBeenCalled()
      expect(onCanvasLeft).not.toHaveBeenCalled()
    })

    it('opens straight away in a mirroring tab, whatever the mirrored draft carries', () => {
      // The canvas is showing the holder's draft, not this tab's work: there is
      // nothing here to save or discard, and this tab cannot save it anyway.
      setupStore({ isDirty: true })
      const wrapper = createSimpleRouterWrapper(['/workbench?editTest=test-42'])
      const params = { ...defaultParams(), isMirroring: true, workbenchStatus: 'running' }
      renderHook(() => useTestLifecycle(params), { wrapper })

      expect(params.setShowSwitchTestDialog).not.toHaveBeenCalled()
      expect(mockLoadTest).toHaveBeenCalledWith('test-42')
    })

    it('skips loading when editTest matches current editingTestId and the canvas is hydrated', () => {
      setupStore({
        editingTestId: 'test-42',
        nodes: [{ id: 'n1', data: {} }],
      })
      const wrapper = createSimpleRouterWrapper(['/workbench?editTest=test-42'])
      const params = defaultParams()
      renderHook(() => useTestLifecycle(params), { wrapper })

      expect(mockLoadTest).not.toHaveBeenCalled()
      expect(params.setShowSwitchTestDialog).not.toHaveBeenCalled()
    })

    it('loads when editTest matches the persisted editingTestId but the canvas is empty (regression guard)', () => {
      // Fresh page load rehydrates only the persisted id; skipping loadTest
      // here left the workbench on "Preparing workbench…" forever.
      setupStore({ editingTestId: 'test-42' })
      const wrapper = createSimpleRouterWrapper(['/workbench?editTest=test-42'])
      const params = defaultParams()
      renderHook(() => useTestLifecycle(params), { wrapper })

      expect(mockLoadTest).toHaveBeenCalledWith('test-42')
      expect(params.setShowSwitchTestDialog).not.toHaveBeenCalled()
    })

    it('brings back the edits a reload left behind before it asks about another Test (REQ-5.2.1.5)', () => {
      mockTestDrafts = { 'test-1': { isDirty: true } }
      setupStore({ editingTestId: 'test-1' })
      const params = defaultParams()
      const { result, rerender } = renderHook(() => useTestLifecycle(params), {
        wrapper: createSimpleRouterWrapper(['/workbench?editTest=test-2']),
      })

      expect(mockLoadTest).toHaveBeenCalledExactlyOnceWith('test-1')
      expect(params.setShowSwitchTestDialog).not.toHaveBeenCalled()

      setupStore({ editingTestId: 'test-1', nodes: [{ id: 'log-1', data: {} }], isDirty: true })
      rerender()

      expect(params.setShowSwitchTestDialog).toHaveBeenCalledExactlyOnceWith(true)
      expect(result.current.pendingEditTestId).toBe('test-2')
      expect(mockLoadTest).toHaveBeenCalledTimes(1)
    })

    it('a reload opens the Test a run is at now, not the earlier one its address names (REQ-5.2.1.5)', () => {
      setupStore({ editingTestId: 'test-1' })
      renderHook(
        () => useTestLifecycle({ ...defaultParams(), workbenchStatus: 'running', recoveredTestId: 'test-2', followsRun: true }),
        { wrapper: createSimpleRouterWrapper(['/workbench?editTest=test-1']) },
      )

      expect(mockLoadTest.mock.calls.map(([testId]) => testId)).toEqual(['test-2'])
    })

    it('waits for session recovery before processing editTest', () => {
      setupStore()
      const wrapper = createSimpleRouterWrapper(['/workbench?editTest=test-42'])
      const params = { ...defaultParams(), isSessionRecoveryComplete: false }
      renderHook(() => useTestLifecycle(params), { wrapper })

      // Should not load yet because session recovery is not complete
      expect(mockLoadTest).not.toHaveBeenCalled()
    })
  })

  describe('pendingEditTestId', () => {
    it('can set and clear pending test id', () => {
      setupStore()
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      const params = defaultParams()
      const { result } = renderHook(() => useTestLifecycle(params), { wrapper })

      act(() => { result.current.setPendingEditTestId('test-99') })
      expect(result.current.pendingEditTestId).toBe('test-99')

      act(() => { result.current.setPendingEditTestId(null) })
      expect(result.current.pendingEditTestId).toBeNull()
    })
  })

  describe('auto-save draft', () => {
    it('saves draft when nodes exist and no editingTestId', () => {
      setupStore({
        nodes: [{ id: 'n1', data: { label: 'A' } }],
        editingTestId: null,
      })
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      const params = defaultParams()
      renderHook(() => useTestLifecycle(params), { wrapper })

      expect(mockSaveDraft).toHaveBeenCalled()
    })

    it("keeps the ids of a Function's local variables, for a saved and an unsaved Test (REQ-5.2.7.16)", () => {
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      for (const editingTestId of ['test-42', null]) {
        mockSaveDraft.mockClear()
        setupStore({ nodes: [functionWithLocal(CANVAS_LOCAL)], editingTestId, isDirty: true })
        const { unmount } = renderHook(() => useTestLifecycle(defaultParams()), { wrapper })

        expect(mockSaveDraft).toHaveBeenCalledWith(
          expect.objectContaining({ testId: editingTestId, nodes: [functionWithLocal(DRAFT_LOCAL)] }),
        )
        unmount()
      }
    })

    it('does not auto-save draft when editingTestId is set', () => {
      setupStore({
        nodes: [{ id: 'n1', data: { label: 'A' } }],
        editingTestId: 'test-42',
      })
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      const params = defaultParams()
      renderHook(() => useTestLifecycle(params), { wrapper })

      expect(mockSaveDraft).not.toHaveBeenCalled()
    })

    it('clears the saved test draft once undo brings the open test back to clean', () => {
      setupStore({
        nodes: [{ id: 'n1', data: { label: 'A' } }],
        editingTestId: 'test-42',
        isDirty: true,
      })
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      const params = defaultParams()
      const { rerender } = renderHook(() => useTestLifecycle(params), { wrapper })
      expect(mockSaveDraft).toHaveBeenCalledWith(expect.objectContaining({ testId: 'test-42' }))
      expect(mockClearTestDraft).not.toHaveBeenCalled()

      setupStore({
        nodes: [{ id: 'n1', data: { label: 'A' } }],
        editingTestId: 'test-42',
        isDirty: false,
      })
      rerender()

      expect(mockClearTestDraft).toHaveBeenCalledExactlyOnceWith('test-42')
    })

    it('leaves the saved test draft alone when the open test was never dirty', () => {
      setupStore({
        nodes: [{ id: 'n1', data: { label: 'A' } }],
        editingTestId: 'test-42',
        isDirty: false,
      })
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      const params = defaultParams()
      const { rerender } = renderHook(() => useTestLifecycle(params), { wrapper })
      rerender()

      expect(mockClearTestDraft).not.toHaveBeenCalled()
    })
  })

  describe('session recovery', () => {
    it('loads test from recovered test id when available', () => {
      setupStore({ editingTestId: null })
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      const params = { ...defaultParams(), recoveredTestId: 'recovered-1' }
      renderHook(() => useTestLifecycle(params), { wrapper })

      expect(mockLoadTest).toHaveBeenCalledWith('recovered-1', { silentNotFound: true })
    })

    it('skips session recovery when recoveredTestId matches editingTestId', () => {
      // When editingTestId matches recoveredTestId, session recovery is skipped.
      // However, the persisted-test restoration effect will still reload if nodes are empty.
      setupStore({ editingTestId: 'test-42', nodes: [{ id: 'n1', data: {} }] })
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      const params = { ...defaultParams(), recoveredTestId: 'test-42' }
      renderHook(() => useTestLifecycle(params), { wrapper })

      // With nodes present, neither session recovery nor persisted-test restore fires
      expect(mockLoadTest).not.toHaveBeenCalled()
    })

    it('skips recovery when editTest param is present', () => {
      setupStore({ editingTestId: null })
      const wrapper = createSimpleRouterWrapper(['/workbench?editTest=test-99'])
      const params = { ...defaultParams(), recoveredTestId: 'recovered-1' }
      renderHook(() => useTestLifecycle(params), { wrapper })

      // editTest param should take priority over session recovery
      // mockLoadTest may be called for editTest, but NOT for recovered-1
      const recoveryCall = mockLoadTest.mock.calls.find(
        (call: unknown[]) => call[0] === 'recovered-1'
      )
      expect(recoveryCall).toBeUndefined()
    })

    it('loads a recovered Test once while the run status changes', () => {
      setupStore({ editingTestId: null })
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      const params = { ...defaultParams(), recoveredTestId: 'recovered-1' }
      const { rerender } = renderHook(
        ({ workbenchStatus }) => useTestLifecycle({ ...params, workbenchStatus }),
        { wrapper, initialProps: { workbenchStatus: 'running' } }
      )
      expect(mockLoadTest).toHaveBeenCalledTimes(1)

      rerender({ workbenchStatus: 'paused' })

      expect(mockLoadTest.mock.calls).toEqual([['recovered-1', { silentNotFound: true }]])
    })

    it.each(['passed', 'failed', 'stopped', 'skipped'])(
      'leaves the test of a recovered run that already %s off the canvas and reveals the blank canvas',
      (workbenchStatus) => {
        setupStore({ editingTestId: null, nodes: [] })
        const wrapper = createSimpleRouterWrapper(['/workbench'])
        const params = { ...defaultParams(), workbenchStatus, recoveredTestId: 'recovered-1' }
        renderHook(() => useTestLifecycle(params), { wrapper })

        expect(mockLoadTest).not.toHaveBeenCalled()
        expect(storeFns.requestFitView).toHaveBeenCalledWith({ padding: 0.2, duration: 0 })
      },
    )

    it('never loads a recovered Test over a Function view', () => {
      setupStore({ editingTestId: null })
      const wrapper = createSimpleRouterWrapper(['/workbench?viewFunction=fn-1&version=1.0.0'])
      const params = { ...defaultParams(), recoveredTestId: 'recovered-1' }
      renderHook(() => useTestLifecycle(params), { wrapper })

      expect(mockLoadTest).not.toHaveBeenCalled()
    })
  })

  describe('persisted test restoration', () => {
    it('restores persisted test when editingTestId exists but canvas is empty', () => {
      setupStore({ editingTestId: 'test-42', nodes: [] })
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      const params = defaultParams()
      renderHook(() => useTestLifecycle(params), { wrapper })

      expect(mockLoadTest).toHaveBeenCalledWith('test-42')
    })

    it('never restores the persisted Test over a Function view', () => {
      setupStore({ editingTestId: 'test-42', nodes: [] })
      const wrapper = createSimpleRouterWrapper(['/workbench?viewFunction=fn-1&version=1.0.0'])
      const params = defaultParams()
      renderHook(() => useTestLifecycle(params), { wrapper })

      expect(mockLoadTest).not.toHaveBeenCalled()
    })
  })

  describe('saved suite and regression variables', () => {
    const SAVED = [
      { name: 'url', type: 'integer' },
      { name: 'region', type: 'string' },
    ]

    function mountWith(
      open: { editingTestId: string | null; editingTestSuiteIds: string[] },
      gone: Array<{ name: string; type: string }> = [],
    ) {
      setupStore({ nodes: [{ id: 'n1', data: {} }] })
      const stored = [{ name: 'url', type: 'string' }, ...gone]
      Object.assign(useWorkflowStore, {
        getState: () => ({
          ...mockGetState(),
          ...open,
          namespaceVariables: { system: [], suite: stored, regression: stored },
        }),
      })
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      const params = defaultParams()
      renderHook(() => useTestLifecycle(params), { wrapper })
    }

    function fire(type: string, detail: Record<string, unknown>) {
      globalThis.dispatchEvent(new CustomEvent(type, { detail: { ...detail, variables: SAVED } }))
    }

    it('takes the saved variables of a suite the open Test is in', () => {
      mountWith({ editingTestId: 'test-42', editingTestSuiteIds: [] })
      fire('suite-variables-changed', { testIds: ['test-7'] })
      expect(storeFns.setNamespaceVariables).not.toHaveBeenCalled()

      fire('suite-variables-changed', { testIds: ['test-7', 'test-42'] })
      expect(storeFns.setNamespaceVariables).toHaveBeenCalledExactlyOnceWith('suite', SAVED)
    })

    it('ignores saved suite variables while no Test is open', () => {
      mountWith({ editingTestId: null, editingTestSuiteIds: [] })
      fire('suite-variables-changed', { testIds: ['test-42'] })

      expect(storeFns.setNamespaceVariables).not.toHaveBeenCalled()
    })

    it("takes the saved variables of a regression one of the Test's suites is in", () => {
      mountWith({ editingTestId: 'test-42', editingTestSuiteIds: ['suite-1', 'suite-2'] })
      fire('regression-variables-changed', { suiteIds: ['suite-9'] })
      expect(storeFns.setNamespaceVariables).not.toHaveBeenCalled()

      fire('regression-variables-changed', { suiteIds: ['suite-9', 'suite-2'] })
      expect(storeFns.setNamespaceVariables).toHaveBeenCalledExactlyOnceWith('regression', SAVED)
    })

    it('ignores saved regression variables while the Test is in no suite', () => {
      mountWith({ editingTestId: 'test-42', editingTestSuiteIds: [] })
      fire('regression-variables-changed', { suiteIds: ['suite-1'] })

      expect(storeFns.setNamespaceVariables).not.toHaveBeenCalled()
    })

    it('drops a suite variable the save removed or renamed', () => {
      mountWith({ editingTestId: 'test-42', editingTestSuiteIds: [] }, [{ name: 'api_host', type: 'string' }])
      fire('suite-variables-changed', { testIds: ['test-42'] })

      expect(storeFns.setNamespaceVariables).toHaveBeenCalledExactlyOnceWith('suite', SAVED)
    })

    it('drops a regression variable the save removed or renamed', () => {
      mountWith({ editingTestId: 'test-42', editingTestSuiteIds: ['suite-2'] }, [{ name: 'reg_env', type: 'string' }])
      fire('regression-variables-changed', { suiteIds: ['suite-2'] })

      expect(storeFns.setNamespaceVariables).toHaveBeenCalledExactlyOnceWith('regression', SAVED)
    })
  })

  describe('initial fitView', () => {
    it('requests fitView for blank canvas on mount', () => {
      setupStore({ editingTestId: null, nodes: [] })
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      const params = defaultParams()
      renderHook(() => useTestLifecycle(params), { wrapper })

      expect(storeFns.requestFitView).toHaveBeenCalledWith({ padding: 0.2, duration: 0 })
    })

    it('waits for session recovery before it reveals a blank canvas', () => {
      setupStore({ editingTestId: null, nodes: [] })
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      const { rerender } = renderHook(
        ({ isSessionRecoveryComplete }) => useTestLifecycle({ ...defaultParams(), isSessionRecoveryComplete }),
        { wrapper, initialProps: { isSessionRecoveryComplete: false } },
      )
      expect(mockLoadTest).not.toHaveBeenCalled()

      expect(storeFns.requestFitView).not.toHaveBeenCalled()

      rerender({ isSessionRecoveryComplete: true })
      expect(storeFns.requestFitView).toHaveBeenCalledWith({ padding: 0.2, duration: 0 })
    })

    it('leaves the reveal to the running test load when recovery finds a live run', () => {
      setupStore({ editingTestId: null, nodes: [] })
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      const { rerender } = renderHook(
        ({ isSessionRecoveryComplete, recoveredTestId }) =>
          useTestLifecycle({ ...defaultParams(), workbenchStatus: 'running', isSessionRecoveryComplete, recoveredTestId }),
        { wrapper, initialProps: { isSessionRecoveryComplete: false, recoveredTestId: null as string | null } },
      )

      expect(storeFns.requestFitView).not.toHaveBeenCalled()

      rerender({ isSessionRecoveryComplete: true, recoveredTestId: 'running-test' })

      expect(mockLoadTest).toHaveBeenCalledWith('running-test', { silentNotFound: true })
      expect(storeFns.requestFitView).not.toHaveBeenCalled()
    })

    it('reveals a mirrored canvas whose test the mirror already set, once recovery is complete', () => {
      setupStore({ editingTestId: 'holder-test', nodes: [{ id: 'n1', data: {} }] })
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      const { rerender } = renderHook(
        ({ isSessionRecoveryComplete }) =>
          useTestLifecycle({ ...defaultParams(), isMirroring: true, isSessionRecoveryComplete }),
        { wrapper, initialProps: { isSessionRecoveryComplete: false } },
      )
      expect(storeFns.requestFitView).not.toHaveBeenCalled()

      rerender({ isSessionRecoveryComplete: true })

      expect(storeFns.requestFitView).toHaveBeenCalledWith({ padding: 0.2, duration: 0 })
      expect(mockLoadTest).not.toHaveBeenCalled()
    })

    it("reveals a mirrored canvas that got the live run's Test before recovery found the run", () => {
      setupStore({ editingTestId: 'running-test', nodes: [{ id: 'n1', data: {} }] })
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      const beforeReads = { isMirroring: false, isSessionRecoveryComplete: false, workbenchStatus: 'idle', recoveredTestId: null as string | null }
      const { rerender } = renderHook((read) => useTestLifecycle({ ...defaultParams(), ...read }), {
        wrapper,
        initialProps: beforeReads,
      })
      rerender({ isMirroring: false, isSessionRecoveryComplete: true, workbenchStatus: 'running', recoveredTestId: 'running-test' })
      rerender({ isMirroring: true, isSessionRecoveryComplete: true, workbenchStatus: 'running', recoveredTestId: 'running-test' })
      expect(mockLoadTest).not.toHaveBeenCalled()

      expect(storeFns.requestFitView).toHaveBeenCalledWith({ padding: 0.2, duration: 0 })
    })

    it('keeps the fit the watched run already asked for on a hidden mirrored canvas (RUNM-11)', () => {
      storeFns.fitViewRequested = true
      setupStore({ editingTestId: 'running-test', nodes: [{ id: 'n1', data: {} }], isCanvasReady: false })
      const liveRun = { ...defaultParams(), workbenchStatus: 'running', recoveredTestId: 'running-test' }
      const { rerender } = renderHook(({ isMirroring }) => useTestLifecycle({ ...liveRun, isMirroring }), {
        wrapper: createSimpleRouterWrapper(['/workbench']),
        initialProps: { isMirroring: false },
      })
      rerender({ isMirroring: true })

      expect(mockLoadTest).not.toHaveBeenCalled()
      expect(storeFns.requestFitView).not.toHaveBeenCalled()
    })

    it('asks for no fit during the run when a tab that already shows the running Test starts to watch', () => {
      setupStore({ editingTestId: 'running-test', nodes: [{ id: 'n1', data: {} }], isCanvasReady: true })
      const liveRun = { ...defaultParams(), workbenchStatus: 'running', recoveredTestId: 'running-test' }
      const { rerender } = renderHook(({ isMirroring }) => useTestLifecycle({ ...liveRun, isMirroring }), {
        wrapper: createSimpleRouterWrapper(['/workbench']),
        initialProps: { isMirroring: false },
      })
      rerender({ isMirroring: true })

      expect(mockLoadTest).not.toHaveBeenCalled()
      expect(storeFns.requestFitView).not.toHaveBeenCalled()
    })

    it('reveals a mirrored canvas although this tab holds a draft of its own, and leaves the draft alone', () => {
      mockDraft = { nodes: [{ id: 'own', position: { x: 0, y: 0 }, data: {} }], edges: [], isDirty: true }
      setupStore({ editingTestId: null, nodes: [{ id: 'n1', data: {} }] })
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      renderHook(() => useTestLifecycle({ ...defaultParams(), isMirroring: true }), { wrapper })

      expect(storeFns.requestFitView).toHaveBeenCalledTimes(1)
      expect(storeFns.requestFitView).toHaveBeenCalledWith({ padding: 0.2, duration: 0 })
      expect(storeFns.setNodes).not.toHaveBeenCalled()
    })

    it('asks for no fit when a tab that already shows its own Test starts to watch (RUNM-11)', async () => {
      setupStore({ editingTestId: 'own-test', nodes: [{ id: 'n1', data: {} }], isCanvasReady: true })
      const role = { isMirroring: false }
      const { result, rerender } = renderHook(
        () => ({ lifecycle: useTestLifecycle({ ...defaultParams(), ...role }), navigate: useNavigate(), at: useLocation() }),
        { wrapper: createSimpleRouterWrapper(['/workbench?editTest=own-test']) },
      )
      expect(storeFns.requestFitView).not.toHaveBeenCalled()

      role.isMirroring = true
      rerender()
      await act(async () => {
        await result.current.navigate('/workbench', { replace: true })
      })

      expect(result.current.at.search).toBe('')
      expect(storeFns.requestFitView).not.toHaveBeenCalled()
    })
  })

  describe('system namespace variables', () => {
    function mount() {
      setupStore()
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      const params = defaultParams()
      return renderHook(() => useTestLifecycle(params), { wrapper })
    }

    it('stores the system namespace when the read succeeds', async () => {
      vi.mocked(fetchSystemVariables).mockResolvedValue({
        api_host: { type: 'string', value: 'x', secret: false },
      })
      vi.mocked(convertSystemVariables).mockReturnValue([{ name: 'api_host', type: 'string' }])

      await act(async () => {
        mount()
      })

      expect(storeFns.setNamespaceVariables).toHaveBeenCalledWith('system', [
        { name: 'api_host', type: 'string' },
      ])
      expect(usePageBlockStore.getState().block).toBeNull()
    })

    it('leaves the stored namespace alone when the server reports none', async () => {
      vi.mocked(fetchSystemVariables).mockResolvedValue({})

      await act(async () => {
        mount()
      })

      expect(storeFns.setNamespaceVariables).not.toHaveBeenCalledWith('system', [])
      expect(usePageBlockStore.getState().block).toBeNull()
    })

    it('ignores a system variables read that lands after the canvas is gone', async () => {
      let releaseRead: (value: Record<string, never>) => void = () => {}
      vi.mocked(fetchSystemVariables).mockReturnValue(
        new Promise((resolve) => {
          releaseRead = resolve
        })
      )
      vi.mocked(convertSystemVariables).mockReturnValue([{ name: 'api_host', type: 'string' }])

      const { unmount } = mount()
      unmount()

      await act(async () => {
        releaseRead({})
        await Promise.resolve()
      })

      expect(storeFns.setNamespaceVariables).not.toHaveBeenCalledWith('system', [
        { name: 'api_host', type: 'string' },
      ])
    })

    it('blocks the page instead of overwriting the namespace when the read fails', async () => {
      vi.mocked(fetchSystemVariables).mockRejectedValue(new Error('System vars API down'))

      await act(async () => {
        mount()
      })

      const block = usePageBlockStore.getState().block
      expect(block?.title).toBe('Could not load system variables')
      expect(block?.detail.message).toBe('System vars API down')
      expect(storeFns.setNamespaceVariables).not.toHaveBeenCalledWith('system', [])
    })

    it('clears the block and stores the namespace when the retry succeeds', async () => {
      vi.mocked(fetchSystemVariables)
        .mockRejectedValueOnce(new Error('System vars API down'))
        .mockResolvedValueOnce({ api_host: { type: 'string', value: 'x', secret: false } })
      vi.mocked(convertSystemVariables).mockReturnValue([{ name: 'api_host', type: 'string' }])

      await act(async () => {
        mount()
      })
      await act(async () => {
        await usePageBlockStore.getState().block!.retry()
      })

      expect(usePageBlockStore.getState().block).toBeNull()
      expect(storeFns.setNamespaceVariables).toHaveBeenCalledWith('system', [
        { name: 'api_host', type: 'string' },
      ])
    })

    it('keeps the block with the newest reason when the retry fails again', async () => {
      vi.mocked(fetchSystemVariables)
        .mockRejectedValueOnce(new Error('System vars API down'))
        .mockRejectedValueOnce(new Error('Still down'))

      await act(async () => {
        mount()
      })
      await act(async () => {
        await expect(usePageBlockStore.getState().block!.retry()).rejects.toThrow('Still down')
      })

      expect(usePageBlockStore.getState().block?.detail.message).toBe('Still down')
    })
  })

  describe('save re-sync reports', () => {
    function mount() {
      setupStore()
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      const params = defaultParams()
      return renderHook(() => useTestLifecycle(params), { wrapper })
    }

    function reportResync() {
      usePageBlockStore.getState().setBlock({
        owner: SAVE_RESYNC_OWNER,
        label: 'saved test',
        detail: { message: 'Secret store unavailable' },
        retry: vi.fn().mockResolvedValue(undefined),
      })
    }

    it('drops a save re-sync report after the canvas is gone', async () => {
      let canvas!: ReturnType<typeof mount>
      await act(async () => {
        canvas = mount()
      })

      canvas.unmount()
      act(() => reportResync())

      expect(usePageBlockStore.getState().block).toBeNull()
    })

    it('takes save re-sync reports again on a remounted canvas', async () => {
      let canvas!: ReturnType<typeof mount>
      await act(async () => {
        canvas = mount()
      })
      canvas.unmount()

      await act(async () => {
        canvas = mount()
      })
      act(() => reportResync())

      expect(usePageBlockStore.getState().block?.title).toBe('Could not load saved test')
      canvas.unmount()
    })
  })

  describe('the open test suites, refreshed on a return to the Workbench', () => {
    const CHECKOUT = {
      id: 'test-7',
      name: 'Checkout Flow',
      suite_ids: ['suite-1'],
      suite_variables: [{ name: 'base_url', type: 'string' }],
      regression_variables: [{ name: 'region', type: 'string' }],
    }
    const OPEN_BLOCK = { id: 'n1', data: { label: 'Log' } }
    const setEditingTestSuiteIds = vi.fn()
    let openTestId: string | null = 'test-7'

    beforeEach(() => {
      openTestId = 'test-7'
      vi.mocked(fetchTest).mockReset()
      useDeletedTestStore.getState().clear()
      useWorkbenchSessionStore.setState({ isHolder: false, isWatching: false })
    })

    function notFound() {
      return Object.assign(new Error('Test not found'), { status: 404 })
    }

    function mount(roles: { isMirroring?: boolean; browsingAway?: boolean } = {}) {
      setupStore({ editingTestId: 'test-7', nodes: [OPEN_BLOCK] })
      ;(useWorkflowStore as unknown as { getState: () => unknown }).getState = () => ({
        ...mockGetState(),
        editingTestId: openTestId,
        editingTestName: 'Checkout Flow',
        setEditingTestSuiteIds,
      })
      const params = { ...defaultParams(), ...roles }
      const wrapper = createSimpleRouterWrapper(['/workbench'])
      return renderHook(() => ({ lifecycle: useTestLifecycle(params), navigate: useNavigate() }), { wrapper })
    }

    async function returnToWorkbench(view: ReturnType<typeof mount>) {
      await act(async () => {
        await view.result.current.navigate('/workbench?from=suite')
      })
    }

    it('blocks the Workbench with the retry card when the read fails, and the retry applies the suites', async () => {
      vi.mocked(fetchTest)
        .mockRejectedValueOnce(new Error('Service Unavailable'))
        .mockResolvedValueOnce(CHECKOUT as never)
      const view = mount()

      await returnToWorkbench(view)

      const block = usePageBlockStore.getState().block
      expect(block?.title).toBe('Could not load suite variables')
      expect(block?.detail.message).toBe('Service Unavailable')
      expect(setEditingTestSuiteIds).not.toHaveBeenCalled()

      await act(async () => {
        await usePageBlockStore.getState().block!.retry()
      })

      expect(usePageBlockStore.getState().block).toBeNull()
      expect(setEditingTestSuiteIds).toHaveBeenCalledWith(['suite-1'])
      expect(storeFns.setNamespaceVariables).toHaveBeenCalledWith('suite', [{ name: 'base_url', type: 'string' }])
      expect(storeFns.setNamespaceVariables).toHaveBeenCalledWith('regression', [{ name: 'region', type: 'string' }])
    })

    it('shows the deleted-test dialog, not the retry card, when the open test is gone', async () => {
      vi.mocked(fetchTest).mockRejectedValueOnce(notFound())
      const view = mount()

      await returnToWorkbench(view)

      expect(useDeletedTestStore.getState().info).toEqual({ testId: 'test-7', testName: 'Checkout Flow' })
      expect(usePageBlockStore.getState().block).toBeNull()
    })

    it('in a watching tab, drops the suites of a watched test that is gone and raises no dialog', async () => {
      vi.mocked(fetchTest).mockRejectedValueOnce(notFound())
      const view = mount({ isMirroring: true })

      await returnToWorkbench(view)

      expect(useDeletedTestStore.getState().info).toBeNull()
      expect(usePageBlockStore.getState().block).toBeNull()
      expect(setEditingTestSuiteIds).toHaveBeenCalledWith([])
      expect(storeFns.setNamespaceVariables).toHaveBeenCalledWith('suite', [])
      expect(storeFns.setNamespaceVariables).toHaveBeenCalledWith('regression', [])
    })

    it('a watcher browsing on its own gets the dialog for the test it opened', async () => {
      vi.mocked(fetchTest).mockRejectedValueOnce(notFound())
      const view = mount({ isMirroring: true, browsingAway: true })

      await returnToWorkbench(view)

      expect(useDeletedTestStore.getState().info).toEqual({ testId: 'test-7', testName: 'Checkout Flow' })
      expect(setEditingTestSuiteIds).not.toHaveBeenCalled()
    })

    it.each([
      ['a tab that mirrors another holder', { isMirroring: true }, true],
      ['a watcher browsing on its own', { isMirroring: true, browsingAway: true }, false],
      ['a tab that holds or is idle', {}, false],
    ])('marks the deleted-test reports as watching only in a watching tab: %s', (_case, roles, watching) => {
      useDeletedTestStore.getState().setWatching(!watching)

      mount(roles)

      expect(useDeletedTestStore.getState().watching).toBe(watching)
      useDeletedTestStore.getState().setWatching(false)
    })

    it('drops the answer when another test is open by the time it comes back', async () => {
      let answer: (details: unknown) => void = () => {}
      vi.mocked(fetchTest).mockReturnValueOnce(new Promise((resolve) => { answer = resolve }) as never)
      const view = mount()
      await returnToWorkbench(view)

      openTestId = 'test-8'
      await act(async () => {
        answer(CHECKOUT)
        await Promise.resolve()
      })

      expect(setEditingTestSuiteIds).not.toHaveBeenCalled()
      expect(storeFns.setNamespaceVariables).not.toHaveBeenCalledWith('suite', expect.anything())
    })

    it('raises nothing for a test that is no longer open when it turns out to be gone', async () => {
      let fail: (reason: unknown) => void = () => {}
      vi.mocked(fetchTest).mockReturnValueOnce(new Promise((_, reject) => { fail = reject }) as never)
      const view = mount()
      await returnToWorkbench(view)

      openTestId = 'test-8'
      await act(async () => {
        fail(notFound())
        await Promise.resolve()
      })

      expect(useDeletedTestStore.getState().info).toBeNull()
      expect(usePageBlockStore.getState().block).toBeNull()
    })

    describe('a mount of the Workbench', () => {
      function mountOver(
        nodes: Array<{ id: string; data: Record<string, unknown> }>,
        roles: { isMirroring?: boolean; browsingAway?: boolean; isRoleKnown?: boolean } = {},
        url = '/workbench',
      ) {
        setupStore({ editingTestId: 'test-7', nodes })
        ;(useWorkflowStore as unknown as { getState: () => unknown }).getState = () => ({
          ...mockGetState(),
          nodes,
          editingTestId: openTestId,
          editingTestName: 'Checkout Flow',
          setEditingTestSuiteIds,
        })
        const params = defaultParams()
        const wrapper = createSimpleRouterWrapper([url])
        return renderHook((now: typeof roles) => useTestLifecycle({ ...params, ...now }), { wrapper, initialProps: roles })
      }

      async function settle() {
        await act(async () => {
          await Promise.resolve()
          await Promise.resolve()
        })
      }

      it('over a canvas that still holds the open Test reads its suites once and replaces the names', async () => {
        vi.mocked(fetchTest).mockResolvedValue(CHECKOUT as never)

        mountOver([OPEN_BLOCK])

        await vi.waitFor(() => {
          expect(setEditingTestSuiteIds).toHaveBeenCalledWith(['suite-1'])
        })
        expect(fetchTest).toHaveBeenCalledExactlyOnceWith('test-7')
        expect(storeFns.setNamespaceVariables).toHaveBeenCalledWith('suite', [{ name: 'base_url', type: 'string' }])
        expect(storeFns.setNamespaceVariables).toHaveBeenCalledWith('regression', [{ name: 'region', type: 'string' }])
      })

      it('over an empty canvas reads no suites, since opening the Test reads them', async () => {
        vi.mocked(fetchTest).mockResolvedValue(CHECKOUT as never)

        mountOver([])
        await settle()

        expect(fetchTest).not.toHaveBeenCalled()
      })

      it.each([
        ['that watches', { isMirroring: true }],
        ['whose last role was watching, before the watch shows', { isMirroring: false }],
      ])('in a tab %s reads the suites of the Test it shows again (REQ-5.2.1.35)', async (_case, roles) => {
        vi.mocked(fetchTest).mockResolvedValue(CHECKOUT as never)
        useWorkbenchSessionStore.setState({ isHolder: false, isWatching: true })

        mountOver([OPEN_BLOCK], roles)

        await vi.waitFor(() => expect(setEditingTestSuiteIds).toHaveBeenCalledWith(['suite-1']))
        expect(fetchTest).toHaveBeenCalledExactlyOnceWith('test-7')
        expect(storeFns.setNamespaceVariables).toHaveBeenCalledWith('suite', [{ name: 'base_url', type: 'string' }])
      })

      it('in a watching tab raises no dialog for a Test that is gone', async () => {
        vi.mocked(fetchTest).mockRejectedValue(notFound())

        mountOver([OPEN_BLOCK], { isMirroring: true })

        await vi.waitFor(() => expect(fetchTest).toHaveBeenCalledExactlyOnceWith('test-7'))
        await settle()
        expect(useDeletedTestStore.getState().info).toBeNull()
        expect(usePageBlockStore.getState().block).toBeNull()
      })

      describe('in a tab that watched before, over a Test that is gone', () => {
        let fail: (reason: unknown) => void = () => {}

        beforeEach(() => {
          useWorkbenchSessionStore.setState({ isHolder: false, isWatching: true })
          vi.mocked(fetchTest).mockReturnValueOnce(new Promise((_, reject) => { fail = reject }) as never)
        })

        async function answerGone() {
          expect(fetchTest).toHaveBeenCalledExactlyOnceWith('test-7')
          fail(notFound())
          await settle()
        }

        it('raises no dialog while the role of this mount is not known', async () => {
          mountOver([OPEN_BLOCK], { isRoleKnown: false })

          await answerGone()

          expect(useDeletedTestStore.getState().info).toBeNull()
          expect(usePageBlockStore.getState().block).toBeNull()
          expect(setEditingTestSuiteIds).toHaveBeenCalledWith([])
        })

        it.each([
          ['it holds the session', { isRoleKnown: true }],
          ['it browses on its own', { isRoleKnown: false, browsingAway: true }],
        ])('raises the dialog once the role of now says that %s', async (_case, now) => {
          const { rerender } = mountOver([OPEN_BLOCK], { isRoleKnown: false })
          rerender(now)

          await answerGone()

          expect(useDeletedTestStore.getState().info).toEqual({ testId: 'test-7', testName: 'Checkout Flow' })
        })
      })

      it('over a canvas that holds another Test, with a URL that opens a Test, reads only the opened Test', async () => {
        vi.mocked(fetchTest).mockResolvedValue(CHECKOUT as never)

        mountOver([OPEN_BLOCK], {}, '/workbench?editTest=test-9')
        await settle()

        expect(mockLoadTest).toHaveBeenCalledExactlyOnceWith('test-9')
        expect(fetchTest).not.toHaveBeenCalledWith('test-7')
      })
    })

    it('raises nothing when the read answers after the Workbench is gone', async () => {
      let fail: (reason: unknown) => void = () => {}
      vi.mocked(fetchTest).mockReturnValueOnce(new Promise((_, reject) => { fail = reject }) as never)
      const view = mount()
      await returnToWorkbench(view)

      view.unmount()
      await act(async () => {
        fail(notFound())
        await Promise.resolve()
      })

      expect(useDeletedTestStore.getState().info).toBeNull()
    })
  })
})

describe('toNamespaceEntries', () => {
  it('passes through standard types unchanged', () => {
    const result = toNamespaceEntries([
      { name: 'host', type: 'string' },
      { name: 'port', type: 'integer' },
      { name: 'enabled', type: 'boolean' },
    ])

    expect(result).toEqual([
      { name: 'host', type: 'string' },
      { name: 'port', type: 'integer' },
      { name: 'enabled', type: 'boolean' },
    ])
  })

  it('returns an empty array for empty input', () => {
    expect(toNamespaceEntries([])).toEqual([])
  })
})
