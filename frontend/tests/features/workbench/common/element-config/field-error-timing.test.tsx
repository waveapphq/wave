/** Block sheet field errors wait until left or Save (FIELDERR-1, FIELDERR-3, FIELD-15, REQ-3.4.2.2). */

import '../../../../utils/tree-sitter-setup'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PLUGIN_INPUTS, PLUGIN_OUTPUTS } from '@/features/workbench/lib/node-parameters'

vi.mock('@/features/profiles/api/crud', () => ({
  fetchProfiles: vi.fn(async () => ({ data: [], total: 0 })),
  fetchProfileTypeSchema: vi.fn(async () => []),
}))

vi.mock('@/services/tls-capabilities', () => ({
  fetchTlsCapabilities: vi.fn(async () => ({ ciphers: [] })),
}))

vi.mock('@/features/functions/hooks/use-function-versions', () => ({
  useFunctionVersions: () => ({ versions: [], latest: '', isLoading: false, failed: false, retry: () => {} }),
}))

vi.mock('@/hooks/use-viewport', () => ({
  useViewport: () => ({
    width: 1280,
    height: 800,
    breakpoint: 'xl',
    isAtLeast: () => true,
    isBelow: () => false,
    isMobile: false,
    isTablet: false,
    isDesktop: true,
    sidebarShouldBeVisible: true,
    canvasInteractionEnabled: true,
    isTouchDevice: false,
  }),
}))

// CodeMirror does not work in jsdom; the expression box is a plain input.
vi.mock('@/features/workbench/common/element-config/expressions/expression-field', () => ({
  ExpressionField: ({ name, value, onChange }: { name: string; value: string; onChange: (v: string) => void }) => (
    <div data-testid={`param-input-${name}`}>
      <input data-testid={`mock-expression-field-${name}`} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  ),
}))

vi.mock('@/features/workbench/common/variables/variable-inspect-modal/value-editor-sheet', () => ({
  ValueEditorSheet: () => null,
}))

const mockWorkflowStore = {
  variables: [{ name: 'x', type: 'integer' }] as Array<{ name: string; type: string }>,
  namespaceVariables: { system: [], suite: [], regression: [] },
  nodes: [] as Array<{ id: string; data: Record<string, unknown> }>,
  edges: [] as Array<{ source: string; target: string; sourceHandle?: string }>,
  selectNodesInRect: vi.fn(),
  chainSelect: vi.fn(),
  handleShiftPaneClick: vi.fn(),
  setConfigSheetDirty: vi.fn(),
  drillPath: [] as Array<{ nodeId: string; label: string }>,
  pausedNodeId: null as string | null,
  setNodeSyntaxIssues: vi.fn(),
  updateNode: vi.fn(),
  setEdges: vi.fn(),
  addVariable: vi.fn(),
  updateVariable: vi.fn(),
  closeConfigModal: vi.fn(),
  clearPulseValidationNodeId: vi.fn(),
  transaction: vi.fn((cb: () => void) => cb()),
  requestSecretPromotion: vi.fn(),
}

vi.mock('@/features/workbench/stores/workflow-store', () => ({
  useWorkflowStore: Object.assign(
    (selector?: (state: typeof mockWorkflowStore) => unknown) =>
      selector ? selector(mockWorkflowStore) : mockWorkflowStore,
    { getState: () => mockWorkflowStore },
  ),
}))

vi.mock('@/features/workbench/hooks/use-workbench-run', () => ({
  useWorkbenchRun: () => ({
    status: 'idle',
    sessionId: null,
    isRunning: false,
    repeatBlockDraft: vi.fn(async () => undefined),
    canRunBlockDraft: vi.fn(() => true),
  }),
}))

vi.mock('@/hooks/use-environments', () => ({
  useEnvironments: () => ({
    environments: [{ id: 'env-1', name: 'Lab' }],
    readLatest: async () => [{ id: 'env-1', name: 'Lab' }],
    loading: false,
    loaded: true,
    hasEnvironments: true,
    refresh: vi.fn(),
  }),
}))

const SETTINGS_NOTE = 'Save is disabled: the settings have errors'
const EMPTY_LIST = 'At least one assertion is required'

const FRESH_ASSERT = {
  id: 'node-assert',
  name: 'Assert',
  elementType: 'assert',
  version: '1.0',
  availableVersions: ['1.0'],
  parameters: [],
  outputs: [{ name: 'passed', type: 'boolean', description: 'Whether all assertions passed' }],
  currentValues: {},
  outputBindings: {},
}

const FRESH_WAIT = {
  ...FRESH_ASSERT,
  id: 'node-wait',
  name: 'Wait Until',
  elementType: 'wait-until',
  outputs: [],
}

const SHELL_SCRIPT = {
  id: 'node-shell-script',
  name: 'Shell Script',
  elementType: 'shell-script',
  version: '1.0.0',
  availableVersions: ['1.0.0'],
  parameters: PLUGIN_INPUTS['shell-script'],
  outputs: PLUGIN_OUTPUTS['shell-script'],
  currentValues: { script: 'echo hi' },
  outputBindings: {},
}

async function openSheet(element: Record<string, unknown>) {
  const { ElementConfigModal } = await import('@/features/workbench/common/element-config')
  const onSave = vi.fn()
  const onClose = vi.fn()
  render(<ElementConfigModal isOpen={true} onClose={onClose} element={element as never} onSave={onSave} />)
  const sheet = screen.getByTestId('element-config-sheet')
  return { sheet, onSave, onClose, user: userEvent.setup() }
}

const saveButton = (sheet: HTMLElement) => within(sheet).getByRole('button', { name: 'Save' })

/** Save on a sheet whose problems were hidden: nothing saved, the sheet open, Save held with the note. */
function expectSaveRefused(sheet: HTMLElement, onSave: ReturnType<typeof vi.fn>, onClose: ReturnType<typeof vi.fn>) {
  expect(onSave).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()
  expect(screen.getByTestId('element-config-sheet')).toBeInTheDocument()
  expect(saveButton(sheet)).toBeDisabled()
  expect(within(sheet).getByTestId('save-blocked-note').textContent).toBe(SETTINGS_NOTE)
}

async function addLiteralRow(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByTestId('assert-add-assertion'))
  await user.click(screen.getByTestId('assert-add-literal'))
  expect(screen.getByTestId('assert-variable-0')).toBeInTheDocument()
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('A fresh Assert sheet (REQ-3.5.1.11)', () => {
  it('opens with no message anywhere and Save enabled', async () => {
    const { sheet } = await openSheet(FRESH_ASSERT)
    expect(screen.getByTestId('assertion-builder')).toBeInTheDocument()

    expect(within(sheet).queryByText(EMPTY_LIST)).not.toBeInTheDocument()
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument()
    expect(saveButton(sheet)).toBeEnabled()
    expect(within(sheet).queryByTestId('save-blocked-note')).not.toBeInTheDocument()
  })

  it('shows the empty-list message on Save, saves nothing, keeps the sheet open and holds Save with the note', async () => {
    const { sheet, onSave, onClose, user } = await openSheet(FRESH_ASSERT)
    expect(screen.getByTestId('assertion-builder')).toBeInTheDocument()
    expect(saveButton(sheet)).toBeEnabled()

    await user.click(saveButton(sheet))

    expect(within(sheet).getByText(EMPTY_LIST)).toBeInTheDocument()
    expectSaveRefused(sheet, onSave, onClose)
  })

  it('keeps focus where it was when Save shows the hidden problems', async () => {
    const { sheet, user } = await openSheet(FRESH_ASSERT)
    expect(saveButton(sheet)).toBeEnabled()

    await user.click(saveButton(sheet))

    expect(within(sheet).getByText(EMPTY_LIST)).toBeInTheDocument()
    expect(saveButton(sheet)).toHaveFocus()
  })

  it('takes the message and the note away once a complete row is added after a refused Save', async () => {
    const { sheet, user } = await openSheet(FRESH_ASSERT)
    await user.click(saveButton(sheet))
    expect(saveButton(sheet)).toBeDisabled()
    await addLiteralRow(user)

    await user.click(screen.getByTestId('assert-variable-0'))
    await user.click(await screen.findByText('x'))
    await user.click(screen.getByRole('radio', { name: 'Split' }))
    await user.type(screen.getByTestId('param-input-assert-value-0'), '5')

    expect(within(sheet).queryByText(EMPTY_LIST)).not.toBeInTheDocument()
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument()
    expect(saveButton(sheet)).toBeEnabled()
  })
})

describe('A just-added condition row (REQ-3.5.1.11)', () => {
  it('stays quiet while its variable box was never left, with Save enabled', async () => {
    const { sheet, user } = await openSheet(FRESH_ASSERT)

    await addLiteralRow(user)

    expect(screen.queryByTestId('assert-variable-error-0')).not.toBeInTheDocument()
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument()
    expect(saveButton(sheet)).toBeEnabled()
  })

  it('shows Choose a variable. once its variable box is left empty', async () => {
    const { user } = await openSheet(FRESH_ASSERT)
    await addLiteralRow(user)
    expect(screen.queryByTestId('assert-variable-error-0')).not.toBeInTheDocument()

    act(() => screen.getByTestId('assert-variable-0').focus())
    await user.tab()

    expect(screen.getByTestId('assert-variable-error-0')).toHaveTextContent(/^Choose a variable\.$/)
  })

  it('shows Choose a variable. on Save and saves nothing', async () => {
    const { sheet, onSave, onClose, user } = await openSheet(FRESH_ASSERT)
    await addLiteralRow(user)
    expect(screen.queryByTestId('assert-variable-error-0')).not.toBeInTheDocument()

    await user.click(saveButton(sheet))

    expect(screen.getByTestId('assert-variable-error-0')).toHaveTextContent(/^Choose a variable\.$/)
    expectSaveRefused(sheet, onSave, onClose)
  })

  it('keeps Value is required back after a variable pick until Save, then shows it', async () => {
    const { sheet, onSave, onClose, user } = await openSheet(FRESH_ASSERT)
    await addLiteralRow(user)
    await user.click(screen.getByTestId('assert-variable-0'))
    await user.click(await screen.findByText('x'))
    expect(screen.queryByTestId('assert-variable-error-0')).not.toBeInTheDocument()

    expect(screen.queryByTestId('param-error-assert-value-0')).not.toBeInTheDocument()
    expect(saveButton(sheet)).toBeEnabled()
    await user.click(saveButton(sheet))
    expect(screen.getByTestId('param-error-assert-value-0')).toHaveTextContent(/^Value is required$/)
    expectSaveRefused(sheet, onSave, onClose)
  })
})

describe('A fresh Wait Until sheet (REQ-3.5.4.3)', () => {
  it('opens with no red on Timeout or the conditions, and Save enabled', async () => {
    const { sheet } = await openSheet(FRESH_WAIT)
    expect(within(sheet).getByTestId('param-row-timeout')).toBeInTheDocument()

    expect(within(sheet).queryByTestId('param-error-timeout')).not.toBeInTheDocument()
    expect(within(sheet).queryByText(EMPTY_LIST)).not.toBeInTheDocument()
    expect(saveButton(sheet)).toBeEnabled()
  })

  it('shows the Timeout and empty-list messages on Save and saves nothing', async () => {
    const { sheet, onSave, onClose, user } = await openSheet(FRESH_WAIT)
    expect(within(sheet).getByTestId('param-row-timeout')).toBeInTheDocument()

    await user.click(saveButton(sheet))

    expect(within(sheet).getByTestId('param-error-timeout')).toBeInTheDocument()
    expect(within(sheet).getByText(EMPTY_LIST)).toBeInTheDocument()
    expectSaveRefused(sheet, onSave, onClose)
  })

  it('shows the Timeout message once the empty field is left', async () => {
    const { sheet, user } = await openSheet(FRESH_WAIT)
    const timeout = within(sheet).getByTestId('param-input-timeout')
    expect(within(sheet).queryByTestId('param-error-timeout')).not.toBeInTheDocument()

    await user.click(timeout)
    await user.tab()

    expect(within(sheet).getByTestId('param-error-timeout')).toBeInTheDocument()
    expect(within(sheet).queryByText(EMPTY_LIST)).not.toBeInTheDocument()
  })

  it('shows a Timeout below its minimum on the keystroke, before the field is left', async () => {
    const { sheet, user } = await openSheet(FRESH_WAIT)
    const timeout = within(sheet).getByTestId('param-input-timeout')

    await user.type(timeout, '0')

    expect(timeout).toHaveFocus()
    expect(within(sheet).getByTestId('param-error-timeout')).toBeInTheDocument()
  })
})

describe('A Shell Script export name on the sheet (REQ-3.4.2.2)', () => {
  it('keeps a just-added empty name quiet and Save enabled, then shows Name is required on Save', async () => {
    const { sheet, onSave, onClose, user } = await openSheet(SHELL_SCRIPT)

    await user.click(within(sheet).getByTestId('output-list-add'))
    await waitFor(() => expect(within(sheet).getByTestId('output-list-name-0')).toHaveFocus())
    expect(within(sheet).queryByText('Name is required')).not.toBeInTheDocument()
    expect(saveButton(sheet)).toBeEnabled()

    await user.click(saveButton(sheet))

    expect(within(sheet).getByText('Name is required')).toHaveAttribute('role', 'alert')
    expectSaveRefused(sheet, onSave, onClose)
  })

  it('shows a wrong typed name at once and disables Save with the note while it shows', async () => {
    const { sheet, user } = await openSheet(SHELL_SCRIPT)
    await user.click(within(sheet).getByTestId('output-list-add'))
    await waitFor(() => expect(within(sheet).getByTestId('output-list-name-0')).toHaveFocus())

    await user.keyboard('1abc')

    expect(
      within(sheet).getByText(
        'Name must start with a letter or underscore, and contain only letters, numbers, and underscores',
      ),
    ).toHaveAttribute('role', 'alert')
    expect(saveButton(sheet)).toBeDisabled()
    expect(within(sheet).getByTestId('save-blocked-note').textContent).toBe(SETTINGS_NOTE)
  })
})
