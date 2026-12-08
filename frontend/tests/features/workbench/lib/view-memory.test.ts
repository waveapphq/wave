/** View memory: each Test, Function View and draft keeps its own view per drill path (REQ-3.1.1.1). */

import { describe, it, expect } from 'vitest'

import {
  EMPTY_VIEW_MEMORY,
  scopeViewOf,
  withScopeView,
  type ViewScope,
} from '@/features/workbench/lib/view-memory'

const ROOT_VIEW = { x: 10, y: 20, zoom: 0.8 }
const FN_VIEW = { x: -40, y: 5, zoom: 1.2 }

function scope(overrides: Partial<ViewScope> = {}): ViewScope {
  return { editingTestId: null, functionViewMode: null, canvasGeneration: 1, drillPath: [], ...overrides }
}

describe('view memory - owners', () => {
  it('starts with no view', () => {
    expect(scopeViewOf(EMPTY_VIEW_MEMORY, scope({ editingTestId: 'test-a' }))).toBeNull()
  })

  it('gives a Test back the view it was left at', () => {
    const testA = scope({ editingTestId: 'test-a' })
    const memory = withScopeView(EMPTY_VIEW_MEMORY, testA, ROOT_VIEW)

    expect(scopeViewOf(memory, testA)).toEqual(ROOT_VIEW)
  })

  it('keeps the view of a Test while its canvas generation stays the same', () => {
    const memory = withScopeView(EMPTY_VIEW_MEMORY, scope({ editingTestId: 'test-a', canvasGeneration: 3 }), ROOT_VIEW)

    expect(scopeViewOf(memory, scope({ editingTestId: 'test-a', canvasGeneration: 3 }))).toEqual(ROOT_VIEW)
  })

  it('shows another Test no view of the first', () => {
    const memory = withScopeView(EMPTY_VIEW_MEMORY, scope({ editingTestId: 'test-a' }), ROOT_VIEW)

    expect(scopeViewOf(memory, scope({ editingTestId: 'test-b' }))).toBeNull()
  })

  it('keeps the views of a Function View apart from those of a Test', () => {
    const view = scope({ functionViewMode: { functionId: 'fn-1', version: '2' } })
    const memory = withScopeView(EMPTY_VIEW_MEMORY, view, FN_VIEW)

    expect(scopeViewOf(memory, view)).toEqual(FN_VIEW)
    expect(scopeViewOf(memory, scope({ editingTestId: 'test-a' }))).toBeNull()
    expect(scopeViewOf(memory, scope({ functionViewMode: { functionId: 'fn-1', version: '3' } }))).toBeNull()
  })

  it('keeps the views of a draft saved as a Test', () => {
    const draft = scope({ canvasGeneration: 4 })
    const memory = withScopeView(EMPTY_VIEW_MEMORY, draft, ROOT_VIEW)

    expect(scopeViewOf(memory, scope({ editingTestId: 'test-new', canvasGeneration: 4 }))).toEqual(ROOT_VIEW)
  })

  it('starts a draft of a new canvas generation with no view', () => {
    const memory = withScopeView(EMPTY_VIEW_MEMORY, scope({ canvasGeneration: 4 }), ROOT_VIEW)

    expect(scopeViewOf(memory, scope({ canvasGeneration: 5 }))).toBeNull()
  })

  it('starts a Test reopened after a close with no view', () => {
    const open = withScopeView(EMPTY_VIEW_MEMORY, scope({ editingTestId: 'test-a', canvasGeneration: 2 }), ROOT_VIEW)
    const closed = withScopeView(open, scope({ canvasGeneration: 3 }), FN_VIEW)

    expect(scopeViewOf(closed, scope({ editingTestId: 'test-a', canvasGeneration: 4 }))).toBeNull()
  })

  it('drops the old owner views when a new owner records one', () => {
    const memory = withScopeView(EMPTY_VIEW_MEMORY, scope({ editingTestId: 'test-a' }), ROOT_VIEW)
    const next = withScopeView(memory, scope({ editingTestId: 'test-b' }), FN_VIEW)

    expect(next.views).toEqual({ '': FN_VIEW })
  })
})

describe('view memory - drill paths', () => {
  it('keeps one view per drill path of the same Test', () => {
    const root = scope({ editingTestId: 'test-a' })
    const inner = scope({ editingTestId: 'test-a', drillPath: [{ nodeId: 'fn-outer' }, { nodeId: 'fn-inner' }] })
    const memory = withScopeView(withScopeView(EMPTY_VIEW_MEMORY, root, ROOT_VIEW), inner, FN_VIEW)

    expect(scopeViewOf(memory, root)).toEqual(ROOT_VIEW)
    expect(scopeViewOf(memory, inner)).toEqual(FN_VIEW)
    expect(scopeViewOf(memory, scope({ editingTestId: 'test-a', drillPath: [{ nodeId: 'fn-outer' }] }))).toBeNull()
  })

  it('replaces the view of a drill path with the newer one', () => {
    const inner = scope({ editingTestId: 'test-a', drillPath: [{ nodeId: 'fn-outer' }] })
    const memory = withScopeView(withScopeView(EMPTY_VIEW_MEMORY, inner, ROOT_VIEW), inner, FN_VIEW)

    expect(scopeViewOf(memory, inner)).toEqual(FN_VIEW)
  })
})
