/** A publish refused for Blocks set up wrong opens the Cannot Publish Function modal (REQ-3.1.2.4). */

import '../../../utils/tree-sitter-setup'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act } from 'react'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const publishMock = vi.fn()
const createFunctionMock = vi.fn()
const addFunctionVersionMock = vi.fn()

vi.mock('@/features/functions/api/functions-api', async () => {
  const actual = await vi.importActual<typeof import('@/features/functions/api/functions-api')>(
    '@/features/functions/api/functions-api',
  )
  return {
    FunctionsApiError: actual.FunctionsApiError,
    isFunctionAbsent: actual.isFunctionAbsent,
    publishLocalFunction: (...args: unknown[]) => publishMock(...args),
    createFunction: (...args: unknown[]) => createFunctionMock(...args),
    addFunctionVersion: (...args: unknown[]) => addFunctionVersionMock(...args),
    detachPublishedInstance: vi.fn(),
    getFunction: vi.fn(),
    getFunctionVersion: vi.fn(() => new Promise(() => {})),
    listFunctionTags: vi.fn(async () => []),
    listFunctions: vi.fn(async () => ({
      functions: [],
      pagination: { page: 1, per_page: 25, total: 0, total_pages: 0 },
    })),
    listFunctionVersions: vi.fn(),
    validateBumps: vi.fn(),
    deleteFunction: vi.fn(),
    getDependents: vi.fn(),
    batchCreateFunctions: vi.fn(),
    batchDeleteFunctions: vi.fn(),
    exportFunction: vi.fn(),
    exportFunctionsBatch: vi.fn(),
    importFunctions: vi.fn(),
    runScopedFunction: vi.fn(),
  }
})

vi.mock('@/features/functions/hooks/use-function-versions', () => ({
  useFunctionVersions: () => ({ versions: [], latest: '2.0.0', isLoading: false, failed: false, retry: () => {} }),
}))

vi.mock('@/features/functions/hooks/use-allowed-bumps', () => ({
  useAllowedBumps: () => ({ allowed: ['patch', 'minor', 'major'], blocked: {}, isLoading: false, failed: false, retry: () => {} }),
}))

import { FunctionsApiError } from '@/features/functions/api/functions-api'
import { FunctionLifecycleDialogs } from '@/features/functions/canvas/function-lifecycle-dialogs'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { usePageBlockStore } from '@/stores/page-block-store'

const FUNCTION_ID = '00000000-0000-0000-0000-0000000000aa'
const TITLE = 'Cannot Publish Function'
const LINE = '2 validation error(s) must be resolved before publishing.'

const INNER_BLOCKS = [
  { id: 'http-1', type: 'workflowNode', position: { x: 0, y: 0 }, data: { label: 'HTTP Call', nodeType: 'plugin', elementType: 'http-client' } },
  { id: 'shell-1', type: 'workflowNode', position: { x: 200, y: 0 }, data: { label: 'Run Shell', nodeType: 'plugin', elementType: 'shell-exec' } },
]

const BODY = {
  inputs: [],
  outputs: [],
  dependencies: { functions: [], plugins: [] },
  workflow: { nodes: INNER_BLOCKS, edges: [] },
}

const LOCAL_NODE = {
  id: 'fn-local',
  type: 'workflowNode' as const,
  position: { x: 0, y: 0 },
  data: {
    label: 'Fetch Order',
    elementType: 'function',
    nodeType: 'function' as const,
    functionLifecycle: 'local' as const,
    localDefinition: { name: 'Fetch Order', description: '', tags: [], ...BODY },
  },
}

const EDIT_NODE = {
  id: 'fn-shared',
  type: 'workflowNode' as const,
  position: { x: 0, y: 0 },
  data: {
    label: 'Greet User',
    elementType: 'function',
    nodeType: 'function' as const,
    functionLifecycle: 'shared' as const,
    functionId: FUNCTION_ID,
    functionVersion: '2.0.0',
    editMode: true,
    upstreamLink: { functionId: FUNCTION_ID, sourceVersion: '2.0.0' },
    draft: { name: 'Greet User', ...BODY },
  },
}

/** The 422 a publish answers when Blocks in the Function are set up wrong. */
function blockRefusal(): FunctionsApiError {
  const refusal = new FunctionsApiError(422, 'Function has 2 validation error(s)')
  return Object.assign(refusal, {
    details: [
      {
        code: 'REQUIRED_PARAM_MISSING',
        message: "Required parameter 'url' is missing",
        node_id: 'http-1',
        node_label: 'HTTP Call',
        fix_action: null,
        function_id: FUNCTION_ID,
        function_version: '2.0.1',
      },
      {
        code: 'REQUIRED_PARAM_MISSING',
        message: "Required parameter 'command' is missing",
        node_id: 'shell-1',
        node_label: 'Run Shell',
        fix_action: null,
        function_id: FUNCTION_ID,
        function_version: '2.0.1',
      },
    ],
  })
}

function resetStore(): void {
  useWorkflowStore.setState({
    nodes: [],
    edges: [],
    drillPath: [],
    selectedNodeIds: [],
    selectedEdgeIds: [],
    pulseValidationNodeIds: new Set(),
    publishDialogNodeId: null,
    makeLocalDialogNodeId: null,
    publishEditModeDialogNodeId: null,
    dropChangesDialogNodeId: null,
    editingTestId: null,
    isDirty: false,
    functionViewMode: null,
  })
}

function pulsing(): string[] {
  return [...useWorkflowStore.getState().pulseValidationNodeIds].sort((a, b) => a.localeCompare(b))
}

/** The modal and its two rows, as the user reads them. */
function expectRefusalModal(): HTMLElement {
  const modal = screen.getByTestId('validation-error-dialog')
  expect(modal).toHaveAccessibleName(TITLE)
  expect(modal).toHaveAccessibleDescription(LINE)
  expect(within(modal).getByRole('button', { name: 'HTTP Call' })).toBeInTheDocument()
  expect(within(modal).getByText("Required parameter 'url' is missing")).toBeInTheDocument()
  expect(within(modal).getByRole('button', { name: 'Run Shell' })).toBeInTheDocument()
  expect(within(modal).getByText("Required parameter 'command' is missing")).toBeInTheDocument()
  expect(within(modal).getByRole('button', { name: 'Close' })).toBeInTheDocument()
  return modal
}

/** Each row as read: its buttons (path segments, then the Block) and its text with the separators. */
function refusalRows(modal: HTMLElement): Array<{ buttons: string[]; text: string }> {
  return within(within(modal).getByTestId('validation-error-list'))
    .getAllByRole('row')
    .slice(1)
    .map((row) => ({
      buttons: within(row).getAllByRole('button').map((button) => button.textContent ?? ''),
      text: row.textContent ?? '',
    }))
}

beforeEach(() => {
  publishMock.mockReset()
  createFunctionMock.mockReset()
  addFunctionVersionMock.mockReset()
  resetStore()
  usePageBlockStore.setState({ block: null, retrying: false })
})

describe('first publish refused for its Blocks', () => {
  function openFirstPublish(path: 'saved' | 'draft') {
    act(() => {
      useWorkflowStore.setState({
        nodes: [LOCAL_NODE] as never,
        publishDialogNodeId: 'fn-local',
        editingTestId: path === 'saved' ? 'test-1' : null,
        isDirty: false,
      })
    })
    render(<FunctionLifecycleDialogs />)
  }

  async function publishRefused(path: 'saved' | 'draft') {
    const refuse = path === 'saved' ? publishMock : createFunctionMock
    refuse.mockRejectedValueOnce(blockRefusal())
    const user = userEvent.setup()
    openFirstPublish(path)
    await user.type(screen.getByLabelText(/^description$/i), 'Reads one order')
    await user.click(screen.getByRole('button', { name: /^publish$/i }))
    await waitFor(() => expect(refuse).toHaveBeenCalledTimes(1))
    return user
  }

  it.each(['saved', 'draft'] as const)(
    'opens the modal over the open dialog with one row per error, no error line (%s Test)',
    async (path) => {
      await publishRefused(path)

      expect(await screen.findByTestId('validation-error-dialog')).toBeInTheDocument()
      expectRefusalModal()
      expect(screen.getByText('Publish Function').closest('[role="dialog"]')).toBeInTheDocument()
      expect(screen.queryByTestId('publish-dialog-error')).not.toBeInTheDocument()
      expect(useWorkflowStore.getState().publishDialogNodeId).toBe('fn-local')
    },
  )

  it('each row starts with the refused Function as a path segment and a / before the Block', async () => {
    await publishRefused('saved')
    const modal = await screen.findByTestId('validation-error-dialog')
    expectRefusalModal()

    expect(refusalRows(modal)).toEqual([
      { buttons: ['Fetch Order', 'HTTP Call'], text: "Fetch Order/HTTP Call-Required parameter 'url' is missing" },
      { buttons: ['Fetch Order', 'Run Shell'], text: "Fetch Order/Run Shell-Required parameter 'command' is missing" },
    ])
  })

  it('Close returns to the publish dialog with what was typed and makes nothing pulse', async () => {
    const user = await publishRefused('saved')
    const modal = await screen.findByTestId('validation-error-dialog')

    await user.click(within(modal).getByRole('button', { name: 'Close' }))

    await waitFor(() => expect(screen.queryByTestId('validation-error-dialog')).not.toBeInTheDocument())
    expect(screen.getByRole('dialog', { name: /publish function/i })).toBeInTheDocument()
    expect(screen.getByLabelText(/^description$/i)).toHaveValue('Reads one order')
    expect(screen.getByRole('button', { name: /^publish$/i })).not.toBeDisabled()
    expect(pulsing()).toEqual([])
  })

  it('a row jump closes the modal and the publish dialog, drills in, selects the Block and pulses the listed Blocks', async () => {
    const user = await publishRefused('saved')
    const modal = await screen.findByTestId('validation-error-dialog')

    await user.click(within(modal).getByRole('button', { name: 'Run Shell' }))

    await waitFor(() => expect(screen.queryByTestId('validation-error-dialog')).not.toBeInTheDocument())
    expect(useWorkflowStore.getState().publishDialogNodeId).toBeNull()
    expect(useWorkflowStore.getState().drillPath.at(-1)?.nodeId).toBe('fn-local')
    expect(useWorkflowStore.getState().selectedNodeIds).toEqual(['shell-1'])
    expect(pulsing()).toEqual(['http-1', 'shell-1'])
  })

  it('a row jump on a Local Function nested in another drills through both and selects the Block', async () => {
    const outer = {
      id: 'fn-outer',
      type: 'workflowNode' as const,
      position: { x: 0, y: 0 },
      data: {
        label: 'Order Flow',
        elementType: 'function',
        nodeType: 'function' as const,
        functionLifecycle: 'local' as const,
        localDefinition: {
          name: 'Order Flow',
          description: '',
          tags: [],
          inputs: [],
          outputs: [],
          dependencies: { functions: [], plugins: [] },
          workflow: { nodes: [LOCAL_NODE], edges: [] },
        },
      },
    }
    publishMock.mockRejectedValueOnce(blockRefusal())
    const user = userEvent.setup()
    act(() => {
      useWorkflowStore.setState({
        nodes: [outer] as never,
        publishDialogNodeId: 'fn-local',
        editingTestId: 'test-1',
        isDirty: false,
      })
    })
    render(<FunctionLifecycleDialogs />)
    expect(screen.getByTestId('publish-name-input')).toHaveValue('Fetch Order')
    await user.click(screen.getByRole('button', { name: /^publish$/i }))
    await waitFor(() => expect(publishMock).toHaveBeenCalledTimes(1))
    const modal = await screen.findByTestId('validation-error-dialog')

    await user.click(within(modal).getByRole('button', { name: 'Run Shell' }))

    await waitFor(() => expect(screen.queryByTestId('validation-error-dialog')).not.toBeInTheDocument())
    expect(useWorkflowStore.getState().publishDialogNodeId).toBeNull()
    expect(useWorkflowStore.getState().drillPath.map((entry) => entry.nodeId)).toEqual(['fn-outer', 'fn-local'])
    expect(useWorkflowStore.getState().selectedNodeIds).toEqual(['shell-1'])
    expect(pulsing()).toEqual(['http-1', 'shell-1'])
  })

  it('a row jump drills only into the refused Function when a plain Block and another Local Function come before it', async () => {
    const plain = {
      id: 'log-start',
      type: 'workflowNode' as const,
      position: { x: 0, y: 200 },
      data: { label: 'Log Start', nodeType: 'plugin', elementType: 'log' },
    }
    const other = {
      id: 'fn-other',
      type: 'workflowNode' as const,
      position: { x: 200, y: 200 },
      data: {
        label: 'Load Customer',
        elementType: 'function',
        nodeType: 'function' as const,
        functionLifecycle: 'local' as const,
        localDefinition: {
          name: 'Load Customer',
          description: '',
          tags: [],
          inputs: [],
          outputs: [],
          dependencies: { functions: [], plugins: [] },
          workflow: {
            nodes: [
              { id: 'log-inner', type: 'workflowNode', position: { x: 0, y: 0 }, data: { label: 'Log Inner', nodeType: 'plugin', elementType: 'log' } },
            ],
            edges: [],
          },
        },
      },
    }
    publishMock.mockRejectedValueOnce(blockRefusal())
    const user = userEvent.setup()
    act(() => {
      useWorkflowStore.setState({
        nodes: [plain, other, LOCAL_NODE] as never,
        publishDialogNodeId: 'fn-local',
        editingTestId: 'test-1',
        isDirty: false,
      })
    })
    render(<FunctionLifecycleDialogs />)
    expect(screen.getByTestId('publish-name-input')).toHaveValue('Fetch Order')
    await user.click(screen.getByRole('button', { name: /^publish$/i }))
    await waitFor(() => expect(publishMock).toHaveBeenCalledTimes(1))
    const modal = await screen.findByTestId('validation-error-dialog')

    await user.click(within(modal).getByRole('button', { name: 'Run Shell' }))

    await waitFor(() => expect(screen.queryByTestId('validation-error-dialog')).not.toBeInTheDocument())
    expect(useWorkflowStore.getState().publishDialogNodeId).toBeNull()
    expect(useWorkflowStore.getState().drillPath.map((entry) => entry.nodeId)).toEqual(['fn-local'])
    expect(useWorkflowStore.getState().selectedNodeIds).toEqual(['shell-1'])
    expect(pulsing()).toEqual(['http-1', 'shell-1'])
  })

  it('a row jump on a nested Local Function, with the canvas drilled into the outer one, drills through both and selects the Block', async () => {
    const outer = {
      id: 'fn-outer',
      type: 'workflowNode' as const,
      position: { x: 0, y: 0 },
      data: {
        label: 'Order Flow',
        elementType: 'function',
        nodeType: 'function' as const,
        functionLifecycle: 'local' as const,
        localDefinition: {
          name: 'Order Flow',
          description: '',
          tags: [],
          inputs: [],
          outputs: [],
          dependencies: { functions: [], plugins: [] },
          workflow: { nodes: [LOCAL_NODE], edges: [] },
        },
      },
    }
    publishMock.mockRejectedValueOnce(blockRefusal())
    const user = userEvent.setup()
    act(() => {
      useWorkflowStore.setState({
        nodes: [outer] as never,
        drillPath: [{ nodeId: 'fn-outer', label: 'Order Flow' }],
        publishDialogNodeId: 'fn-local',
        editingTestId: 'test-1',
        isDirty: false,
      })
    })
    render(<FunctionLifecycleDialogs />)
    expect(screen.getByTestId('publish-name-input')).toHaveValue('Fetch Order')
    await user.click(screen.getByRole('button', { name: /^publish$/i }))
    await waitFor(() => expect(publishMock).toHaveBeenCalledTimes(1))
    const modal = await screen.findByTestId('validation-error-dialog')

    await user.click(within(modal).getByRole('button', { name: 'HTTP Call' }))

    await waitFor(() => expect(screen.queryByTestId('validation-error-dialog')).not.toBeInTheDocument())
    expect(useWorkflowStore.getState().publishDialogNodeId).toBeNull()
    expect(useWorkflowStore.getState().drillPath.map((entry) => entry.nodeId)).toEqual(['fn-outer', 'fn-local'])
    expect(useWorkflowStore.getState().selectedNodeIds).toEqual(['http-1'])
    expect(pulsing()).toEqual(['http-1', 'shell-1'])
  })

  describe('one row names no Block', () => {
    function refusalWithRowWithoutBlock(): FunctionsApiError {
      const refusal = blockRefusal() as FunctionsApiError & { details: Array<Record<string, unknown>> }
      refusal.details[1] = { code: 'NO_END', message: 'The Function has no End', fix_action: null }
      return refusal
    }

    async function openRefusal() {
      publishMock.mockRejectedValueOnce(refusalWithRowWithoutBlock())
      const user = userEvent.setup()
      openFirstPublish('saved')
      await user.click(screen.getByRole('button', { name: /^publish$/i }))
      return { user, modal: await screen.findByTestId('validation-error-dialog') }
    }

    it('pulses only the Block a row names', async () => {
      const { user, modal } = await openRefusal()

      await user.click(within(modal).getByRole('button', { name: 'HTTP Call' }))

      await waitFor(() => expect(screen.queryByTestId('validation-error-dialog')).not.toBeInTheDocument())
      expect(useWorkflowStore.getState().selectedNodeIds).toEqual(['http-1'])
      expect(pulsing()).toEqual(['http-1'])
    })

    it('a jump from the row without a Block selects nothing on the canvas inside that Function', async () => {
      const { user, modal } = await openRefusal()
      act(() => useWorkflowStore.setState({ drillPath: [{ nodeId: 'fn-local', label: 'Fetch Order' }] }))

      await user.click(within(modal).getByRole('button', { name: 'NO_END' }))

      await waitFor(() => expect(screen.queryByTestId('validation-error-dialog')).not.toBeInTheDocument())
      expect(useWorkflowStore.getState().drillPath.map((entry) => entry.nodeId)).toEqual(['fn-local'])
      expect(useWorkflowStore.getState().selectedNodeIds).toEqual([])
    })
  })

  it('keeps the one-line error for a refusal with one message and no Block', async () => {
    publishMock.mockRejectedValueOnce(new FunctionsApiError(409, "Function name 'Fetch Order' is already in use"))
    const user = userEvent.setup()
    openFirstPublish('saved')
    await user.click(screen.getByRole('button', { name: /^publish$/i }))

    expect(await screen.findByTestId('publish-dialog-error')).toHaveTextContent(
      /^Function name 'Fetch Order' is already in use$/,
    )
    expect(screen.queryByTestId('validation-error-dialog')).not.toBeInTheDocument()
  })
})

describe('edit-mode and library View publish refused for its Blocks', () => {
  function openEditMode(view: boolean) {
    act(() => {
      useWorkflowStore.setState({
        nodes: [EDIT_NODE] as never,
        drillPath: view ? [{ nodeId: 'fn-shared', label: 'Greet User' }] : [],
        editingTestId: view ? null : 'test-1',
        isDirty: true,
        functionViewMode: view ? { functionId: FUNCTION_ID, version: '2.0.0', editable: true } : null,
        publishEditModeDialogNodeId: 'fn-shared',
      })
    })
    render(<FunctionLifecycleDialogs />)
  }

  async function publishRefused(view: boolean) {
    addFunctionVersionMock.mockRejectedValueOnce(blockRefusal())
    const user = userEvent.setup()
    openEditMode(view)
    await user.type(screen.getByTestId('publish-edit-mode-changelog-input'), 'Fix the order read')
    await user.click(screen.getByRole('button', { name: /^publish$/i }))
    const confirm = view
      ? await screen.findByTestId('publish-outcome-single-confirm')
      : await screen.findByRole('button', { name: /publish and set new/i })
    await user.click(confirm)
    await waitFor(() => expect(addFunctionVersionMock).toHaveBeenCalledTimes(1))
    return user
  }

  const outcome = () => screen.queryByText('Publish a new version?')?.closest('[role="alertdialog"]') ?? null

  it.each([
    ['edit-mode publish', false],
    ['library View publish', true],
  ] as const)('%s opens the modal over the confirmation with one row per error, no error line', async (_name, view) => {
    await publishRefused(view)

    expect(await screen.findByTestId('validation-error-dialog')).toBeInTheDocument()
    expectRefusalModal()
    expect(outcome()).toBeInTheDocument()
    expect(screen.queryByTestId('publish-outcome-error')).not.toBeInTheDocument()
    expect(useWorkflowStore.getState().publishEditModeDialogNodeId).toBe('fn-shared')
  })

  it.each([
    ['edit-mode publish', false],
    ['library View publish', true],
  ] as const)('%s: each row starts with the refused Function as a path segment and a / before the Block', async (_name, view) => {
    await publishRefused(view)
    const modal = await screen.findByTestId('validation-error-dialog')
    expectRefusalModal()

    expect(refusalRows(modal)).toEqual([
      { buttons: ['Greet User', 'HTTP Call'], text: "Greet User/HTTP Call-Required parameter 'url' is missing" },
      { buttons: ['Greet User', 'Run Shell'], text: "Greet User/Run Shell-Required parameter 'command' is missing" },
    ])
  })

  it.each([
    ['edit-mode publish', false],
    ['library View publish', true],
  ] as const)('%s: Close returns to the confirmation and makes nothing pulse', async (_name, view) => {
    const user = await publishRefused(view)
    const modal = await screen.findByTestId('validation-error-dialog')

    await user.click(within(modal).getByRole('button', { name: 'Close' }))

    await waitFor(() => expect(screen.queryByTestId('validation-error-dialog')).not.toBeInTheDocument())
    expect(outcome()).toBeInTheDocument()
    expect(useWorkflowStore.getState().publishEditModeDialogNodeId).toBe('fn-shared')
    expect(screen.getByTestId('publish-edit-mode-changelog-input')).toHaveValue('Fix the order read')
    expect(pulsing()).toEqual([])
  })

  it.each([
    ['edit-mode publish', false],
    ['library View publish', true],
  ] as const)('%s: a row jump closes every publish dialog, selects the Block and pulses the listed Blocks', async (_name, view) => {
    const user = await publishRefused(view)
    const modal = await screen.findByTestId('validation-error-dialog')

    await user.click(within(modal).getByRole('button', { name: 'HTTP Call' }))

    await waitFor(() => expect(screen.queryByTestId('validation-error-dialog')).not.toBeInTheDocument())
    expect(outcome()).not.toBeInTheDocument()
    expect(useWorkflowStore.getState().publishEditModeDialogNodeId).toBeNull()
    expect(useWorkflowStore.getState().selectedNodeIds).toEqual(['http-1'])
    expect(pulsing()).toEqual(['http-1', 'shell-1'])
  })

  it('keeps the one-line error on the confirmation for a refusal with one message and no Block', async () => {
    addFunctionVersionMock.mockRejectedValueOnce(
      new FunctionsApiError(409, "Target version '2.0.1' already exists in the library"),
    )
    const user = userEvent.setup()
    openEditMode(false)
    await user.type(screen.getByTestId('publish-edit-mode-changelog-input'), 'Fix the order read')
    await user.click(screen.getByRole('button', { name: /^publish$/i }))
    await user.click(await screen.findByRole('button', { name: /publish and set new/i }))

    expect(await screen.findByTestId('publish-outcome-error')).toHaveTextContent(
      /^Target version '2\.0\.1' already exists in the library$/,
    )
    expect(screen.queryByTestId('validation-error-dialog')).not.toBeInTheDocument()
  })
})
