// The Python editor of the Edit value sheet keeps its setup across rerenders; REQ-3.4.1.2

import '../../../../../utils/tree-sitter-setup'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import { EditorView } from '@codemirror/view'
import { StateEffect, type TransactionSpec } from '@codemirror/state'
import { currentCompletions, startCompletion } from '@codemirror/autocomplete'

vi.mock('@/features/workbench/hooks/use-script-syntax-issues', () => ({
  useScriptSyntaxIssues: () => [],
}))

vi.mock('@/features/workbench/api/python-tools', () => ({
  checkPython: vi.fn(() => Promise.resolve({ issues: [] })),
  completePython: vi.fn(() => Promise.resolve({ items: [] })),
  renamePython: vi.fn(() => Promise.resolve({ edits: [] })),
}))

vi.mock('@/features/workbench/api/sql-tools', () => ({
  checkSql: vi.fn(() => Promise.resolve({ issues: [] })),
  startCatalog: vi.fn(() => new Promise(() => {})),
  getCatalog: vi.fn(() => new Promise(() => {})),
  cancelCatalog: vi.fn(() => Promise.resolve({ status: 'canceled' })),
}))

vi.mock('@/features/workbench/api/opensearch-tools', () => ({
  checkOpenSearch: vi.fn(() => Promise.resolve({ issues: [] })),
  suggestOpenSearch: vi.fn(() => Promise.resolve({ from: 0, to: 0, items: [] })),
  startFields: vi.fn(() => new Promise(() => {})),
  getFields: vi.fn(() => new Promise(() => {})),
  cancelFields: vi.fn(() => Promise.resolve({ status: 'canceled' })),
}))

import { ValueEditorSheet } from '@/features/workbench/common/variables/variable-inspect-modal/value-editor-sheet'

interface PythonInputs {
  inputVariables: Array<{ name: string; type: string }>
  exportNames: string[]
}

const NO_VARIABLES: never[] = []
const onSave = vi.fn()
const onClose = vi.fn()
const onRenameSymbol = vi.fn()

function pythonSheet({ inputVariables, exportNames }: PythonInputs) {
  return (
    <ValueEditorSheet
      label="Script"
      name="code"
      type="string"
      value={'total = threshold + 1\n'}
      isTemplate={false}
      allowTemplate={false}
      allowedFormats={['python']}
      availableVariables={NO_VARIABLES}
      nodeId="node-python"
      inputVariables={inputVariables}
      inputVariableTypes={{ threshold: 'integer' }}
      exportNames={exportNames}
      interpreter="python3"
      onRenameSymbol={onRenameSymbol}
      onSave={onSave}
      onClose={onClose}
    />
  )
}

/** The inputs a Block window hands the sheet on each render: equal content, new arrays. */
function freshInputs(names: string[] = ['threshold']): PythonInputs {
  return {
    inputVariables: names.map((name) => ({ name, type: 'integer' })),
    exportNames: ['total'],
  }
}

function editorView(): EditorView {
  const editor = screen.getByTestId('value-editor-sheet').querySelector('.cm-editor')
  if (!(editor instanceof HTMLElement)) throw new Error('the sheet rendered no editor')
  const view = EditorView.findFromDOM(editor)
  if (!view) throw new Error('the sheet editor has no view')
  return view
}

/** Whether a dispatched transaction replaces the editor's whole setup. */
function isFullReconfigure(spec: TransactionSpec): boolean {
  const effects = spec.effects === undefined ? [] : [spec.effects].flat()
  return effects.some((effect) => effect.is(StateEffect.reconfigure))
}

/** Records every whole-setup reconfigure the open editor receives. */
function watchReconfigures(view: EditorView): () => number {
  const dispatch = vi.spyOn(view, 'dispatch')
  return () =>
    dispatch.mock.calls.filter((call) => call.length === 1 && isFullReconfigure(call[0] as TransactionSpec)).length
}

afterEach(() => {
  onRenameSymbol.mockReset()
})

describe('the Python editor of the Edit value sheet', () => {
  it('keeps its setup when the sheet rerenders with the same inputs', () => {
    const inputs = freshInputs()
    const { rerender } = render(pythonSheet(inputs))
    const view = editorView()
    const reconfigures = watchReconfigures(view)

    rerender(pythonSheet(inputs))

    expect(reconfigures()).toBe(0)
    expect(editorView()).toBe(view)
  })

  it('keeps its setup when the sheet rerenders with unchanged inputs', () => {
    const { rerender } = render(pythonSheet(freshInputs()))
    const view = editorView()
    expect(view.state.doc.toString()).toBe('total = threshold + 1\n')
    const reconfigures = watchReconfigures(view)

    rerender(pythonSheet(freshInputs()))

    expect(reconfigures()).toBe(0)
    expect(editorView()).toBe(view)
  })

  it('keeps its setup when an Input Variable is added, and suggests the new name', async () => {
    const { rerender } = render(pythonSheet(freshInputs()))
    const view = editorView()
    const reconfigures = watchReconfigures(view)

    rerender(pythonSheet(freshInputs(['threshold', 'limit'])))

    expect(reconfigures()).toBe(0)
    expect(editorView()).toBe(view)
    act(() => {
      view.dispatch({ selection: { anchor: view.state.doc.length } })
      startCompletion(view)
    })
    await waitFor(() => {
      expect(currentCompletions(view.state).map((option) => option.label)).toContain('limit')
    })
  })
})
