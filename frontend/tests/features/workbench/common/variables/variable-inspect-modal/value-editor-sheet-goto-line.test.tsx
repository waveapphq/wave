// Go to line stays open while the live check answers; REQ-3.4.1.2, REQ-3.4.1.6, REQ-3.3.2.6

import '../../../../../utils/tree-sitter-setup'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import { EditorView } from '@codemirror/view'
import { currentCompletions, startCompletion } from '@codemirror/autocomplete'
import type { SqlTable } from '@/features/workbench/api/sql-tools'
import type { OpenSearchField, OpenSearchSuggestRequest } from '@/features/workbench/api/opensearch-tools'

// The sheet renders what useScriptSyntaxIssues returns; each test publishes a new findings array itself.
const scriptSyntax = vi.hoisted(() => ({
  issues: [] as Array<{ line: number; message: string; severity?: 'warning'; from?: number; to?: number; type?: string }>,
}))

vi.mock('@/features/workbench/hooks/use-script-syntax-issues', () => ({
  useScriptSyntaxIssues: () => scriptSyntax.issues,
}))

// The Get tables and Get fields results the sheet holds; a test sets them, then rerenders the sheet.
const catalogs = vi.hoisted(() => ({
  tables: null as SqlTable[] | null,
  fields: null as OpenSearchField[] | null,
  jobId: null as string | null,
  start: () => {},
}))

vi.mock('@/features/workbench/hooks/use-sql-catalog', () => ({
  useSqlCatalog: () => ({
    state: catalogs.tables === null ? 'idle' : 'settled',
    tables: catalogs.tables,
    count: catalogs.tables?.length ?? 0,
    error: null,
    start: catalogs.start,
    stop: catalogs.start,
    refresh: catalogs.start,
    settle: catalogs.start,
  }),
}))

vi.mock('@/features/workbench/hooks/use-opensearch-fields', () => ({
  useOpenSearchFields: () => ({
    state: catalogs.fields === null ? 'idle' : 'settled',
    fields: catalogs.fields,
    indexes: null,
    jobId: catalogs.jobId,
    count: catalogs.fields?.length ?? 0,
    error: null,
    start: catalogs.start,
    startIndexes: catalogs.start,
    stop: catalogs.start,
    refresh: catalogs.start,
    settle: catalogs.start,
  }),
}))

vi.mock('@/features/workbench/api/opensearch-tools', () => ({
  checkOpenSearch: vi.fn(() => Promise.resolve({ issues: [] })),
  suggestOpenSearch: vi.fn(() => Promise.resolve({ from: 0, to: 0, items: [] })),
  startFields: vi.fn(() => new Promise(() => {})),
  getFields: vi.fn(() => new Promise(() => {})),
  cancelFields: vi.fn(() => Promise.resolve({ status: 'canceled' })),
}))

vi.mock('@/features/workbench/api/sql-tools', () => ({
  checkSql: vi.fn(() => Promise.resolve({ issues: [] })),
  startCatalog: vi.fn(() => new Promise(() => {})),
  getCatalog: vi.fn(() => new Promise(() => {})),
  cancelCatalog: vi.fn(() => Promise.resolve({ status: 'canceled' })),
}))

vi.mock('@/features/workbench/api/python-tools', () => ({
  checkPython: vi.fn(() => Promise.resolve({ issues: [] })),
  completePython: vi.fn(() => Promise.resolve({ items: [] })),
  renamePython: vi.fn(() => Promise.resolve({ edits: [] })),
}))

import { ValueEditorSheet } from '@/features/workbench/common/variables/variable-inspect-modal/value-editor-sheet'
import { suggestOpenSearch } from '@/features/workbench/api/opensearch-tools'

interface ScriptSheet {
  name: string
  format: 'python' | 'sql' | 'dql' | 'query-dsl'
  doc: string
  message: string
}

// Line 1 of each body starts with `zzq`, the span the finding names.
const SCRIPT_SHEETS: ScriptSheet[] = [
  {
    name: 'Python',
    format: 'python',
    doc: 'zzq\nprint(1)\nx = 2',
    message: "Variable 'zzq' is not defined",
  },
  {
    name: 'SQL',
    format: 'sql',
    doc: 'zzq\nSELECT 1\nFROM t',
    message: "Variable 'zzq' is not defined",
  },
  {
    name: 'DQL',
    format: 'dql',
    doc: 'zzq: ERROR\nand level: 1\nor x: 2',
    message: 'Unknown field zzq',
  },
]

function finding(message: string) {
  return { line: 1, message, severity: 'warning' as const, from: 0, to: 3, type: 'unknown_variable' }
}

// Stable across rerenders, so a rerender changes only what the test changes.
const NO_VARIABLES: never[] = []
const onSave = vi.fn()
const onClose = vi.fn()

function sheetFor({ format, doc }: ScriptSheet) {
  return (
    <ValueEditorSheet
      label="Script"
      name="script"
      type="string"
      value={doc}
      isTemplate={false}
      allowTemplate={false}
      allowedFormats={[format]}
      availableVariables={NO_VARIABLES}
      nodeId="node-script"
      databaseType={format === 'sql' ? 'postgresql' : undefined}
      onSave={onSave}
      onClose={onClose}
    />
  )
}

function editorView(): EditorView {
  const editor = screen.getByTestId('value-editor-sheet').querySelector('.cm-editor')
  if (!(editor instanceof HTMLElement)) throw new Error('the sheet rendered no editor')
  const view = EditorView.findFromDOM(editor)
  if (!view) throw new Error('the sheet editor has no view')
  return view
}

function ctrlG(view: EditorView): void {
  const event = new KeyboardEvent('keydown', { key: 'g', ctrlKey: true, bubbles: true, cancelable: true })
  Object.defineProperty(event, 'keyCode', { get: () => 71 })
  act(() => {
    view.contentDOM.dispatchEvent(event)
  })
}

const lineInput = (view: EditorView) =>
  view.dom.querySelector<HTMLInputElement>('.cm-goto-line input[name=line]')

/** Opens the sheet on `sheet`, puts the cursor on line 2 and opens Go to line there. */
function openPrompt(sheet: ScriptSheet) {
  const rendered = render(sheetFor(sheet))
  const view = editorView()
  act(() => {
    view.dispatch({ selection: { anchor: view.state.doc.line(2).from } })
  })
  ctrlG(view)
  return rendered
}

/** Opens the sheet on `sheet` and opens Go to line at the end of its last line. */
function openPromptAtEnd(sheet: ScriptSheet) {
  const rendered = render(sheetFor(sheet))
  const view = editorView()
  act(() => {
    view.dispatch({ selection: { anchor: view.state.doc.length } })
  })
  ctrlG(view)
  return rendered
}

function askSuggestions(view: EditorView): void {
  act(() => {
    startCompletion(view)
  })
}

beforeEach(() => {
  scriptSyntax.issues = []
  catalogs.tables = null
  catalogs.fields = null
  catalogs.jobId = null
  vi.mocked(suggestOpenSearch).mockClear()
})

describe.each(SCRIPT_SHEETS)('the $name editor of the Edit value sheet', (sheet) => {
  it('keeps an open Go to line prompt when the live check publishes new findings', () => {
    const { rerender } = openPrompt(sheet)
    expect(lineInput(editorView())?.value).toBe('2')
    expect(screen.queryByTestId('value-editor-validation')).not.toBeInTheDocument()

    scriptSyntax.issues = [finding(sheet.message)]
    rerender(sheetFor(sheet))
    expect(screen.getByTestId('value-editor-validation')).toHaveTextContent(`Line 1: ${sheet.message}`)

    expect(lineInput(editorView())).not.toBeNull()
    expect(lineInput(editorView())?.value).toBe('2')
  })

  it('marks the span of a new finding in the open editor', () => {
    const { rerender } = render(sheetFor(sheet))
    expect(editorView().contentDOM.querySelector('.cm-unknown-variable')).toBeNull()

    scriptSyntax.issues = [finding(sheet.message)]
    rerender(sheetFor(sheet))

    expect(editorView().contentDOM.querySelector('.cm-unknown-variable')?.textContent).toBe('zzq')
  })
})

describe('the SQL editor of the Edit value sheet with Get tables', () => {
  const sheet: ScriptSheet = { name: 'SQL', format: 'sql', doc: 'SELECT *\nFROM ', message: '' }

  it('keeps an open Go to line prompt when a Get tables result arrives, and suggests the new tables', async () => {
    const { rerender } = openPromptAtEnd(sheet)
    expect(lineInput(editorView())?.value).toBe('2')
    expect(screen.queryByText('wave_orders')).not.toBeInTheDocument()

    catalogs.tables = [{ schema: 'public', name: 'wave_orders', kind: 'table', columns: [] }]
    rerender(sheetFor(sheet))

    expect(lineInput(editorView())).not.toBeNull()
    expect(lineInput(editorView())?.value).toBe('2')

    const view = editorView()
    askSuggestions(view)
    await waitFor(() => {
      expect(currentCompletions(view.state).map((option) => option.label)).toContain('wave_orders')
    })
  })
})

describe('the DQL editor of the Edit value sheet with Get fields', () => {
  const sheet: ScriptSheet = { name: 'DQL', format: 'dql', doc: 'level: 1\nand ', message: '' }

  it('keeps an open Go to line prompt when a Get fields result arrives, and asks suggestions with the new fields job', async () => {
    const { rerender } = openPromptAtEnd(sheet)
    expect(lineInput(editorView())?.value).toBe('2')
    expect(suggestOpenSearch).not.toHaveBeenCalled()

    catalogs.fields = [{ name: 'log.level', types: ['keyword'], aggregatable: true }]
    catalogs.jobId = 'fields-job-2'
    rerender(sheetFor(sheet))

    expect(lineInput(editorView())).not.toBeNull()
    expect(lineInput(editorView())?.value).toBe('2')

    askSuggestions(editorView())
    await waitFor(() => {
      expect(suggestOpenSearch).toHaveBeenCalled()
    })
    expect(vi.mocked(suggestOpenSearch).mock.calls.at(-1)?.[0]).toMatchObject({ fields_job_id: 'fields-job-2' })
  })
})

const labelsOf = (view: EditorView) => currentCompletions(view.state).map((option) => option.label)

describe('an open suggestion list in the SQL editor of the Edit value sheet', () => {
  const sheet: ScriptSheet = { name: 'SQL', format: 'sql', doc: 'SELECT *\nFROM ', message: '' }

  it('turns the Get tables row into the table names when the Get tables result arrives', async () => {
    const { rerender } = render(sheetFor(sheet))
    const view = editorView()
    act(() => {
      view.dispatch({ selection: { anchor: view.state.doc.length } })
    })
    askSuggestions(view)
    await waitFor(() => {
      expect(labelsOf(view)).toEqual(['Get tables from the database'])
    })

    catalogs.tables = [{ schema: 'public', name: 'wave_orders', kind: 'table', columns: [] }]
    rerender(sheetFor(sheet))

    expect(editorView()).toBe(view)
    await waitFor(() => {
      expect(labelsOf(view)).toEqual(['wave_orders'])
    })
  })
})

const FIELDS_SHEETS: ScriptSheet[] = [
  { name: 'DQL', format: 'dql', doc: 'level: 1\nand ', message: '' },
  { name: 'Query DSL', format: 'query-dsl', doc: '{"query": {"term": {', message: '' },
]

// The server offers fields only for a loaded fields job, as the OpenSearch suggest endpoint does.
function suggestFields(request: OpenSearchSuggestRequest) {
  return Promise.resolve(
    request.fields_job_id === null
      ? { from: request.cursor, to: request.cursor, items: [] }
      : {
          from: request.cursor,
          to: request.cursor,
          items: [{ label: 'log.level', kind: 'field' as const, detail: 'keyword', info: '' }],
        },
  )
}

describe.each(FIELDS_SHEETS)('an open suggestion list in the $name editor of the Edit value sheet', (sheet) => {
  beforeEach(() => {
    vi.mocked(suggestOpenSearch).mockImplementation(suggestFields)
  })

  afterEach(() => {
    vi.mocked(suggestOpenSearch).mockImplementation(() => Promise.resolve({ from: 0, to: 0, items: [] }))
  })

  it('turns the Get fields row into the field names when the Get fields result arrives', async () => {
    const { rerender } = render(sheetFor(sheet))
    const view = editorView()
    act(() => {
      view.dispatch({ selection: { anchor: view.state.doc.length } })
    })
    askSuggestions(view)
    await waitFor(() => {
      expect(labelsOf(view)).toEqual(['Get fields from the cluster'])
    })

    catalogs.fields = [{ name: 'log.level', types: ['keyword'], aggregatable: true }]
    catalogs.jobId = 'fields-job-2'
    rerender(sheetFor(sheet))

    expect(editorView()).toBe(view)
    await waitFor(() => {
      expect(labelsOf(view)).toEqual(['log.level'])
    })
  })
})
