/** New groups, rows, filters and sorts never reuse a saved id (REQ-3.5.1.11, REQ-3.4.1.12, REQ-3.4.1.13). */

import '../../../../utils/tree-sitter-setup'
import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type {
  AssertionBuilderProps,
  AssertionGroup,
  AssertionItem,
  LiteralAssertion,
} from '@/features/workbench/common/config/assertion-builder/types'
import type { TableFilterBlock, TableSort } from '@/features/workbench/common/config/table-transform/types'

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

type BuilderModule = typeof import('@/features/workbench/common/config/assertion-builder/builder')
type FilterModule = typeof import('@/features/workbench/common/config/table-transform/filter-block-builder')
type SortModule = typeof import('@/features/workbench/common/config/table-transform/sort-list-editor')

const VARIABLES = [{ name: 'x', type: 'integer' }]

function savedRow(id: string): LiteralAssertion {
  return { id, type: 'literal', variable: 'x', value_type: 'integer', operator: 'equals', reference_value: 1 }
}

/** The ids a saved Test holds after the editors gave the first items of earlier sessions theirs. */
const SAVED_GROUP: AssertionGroup = { id: 'group-1', type: 'group', items: [savedRow('lit-1')] }
const SAVED_EXPRESSION = { id: 'expr-1', type: 'expression' as const, expression: 'x > 0' }
const SAVED_FILTER: TableFilterBlock = {
  id: 'csv-filter-1',
  column: { mode: 'name', value: 'status' },
  asType: 'string',
  conditions: [
    { id: 'lit-1', type: 'literal', variable: '_cell', value_type: 'string', operator: 'equals', reference_value: 'up' },
    { type: 'operator', value: 'or' },
    { id: 'csv-filter-cond-1', type: 'expression', expression: "_cell == 'down'" },
  ],
}
const SAVED_SORT: TableSort = { id: 'csv-sort-1', column: { mode: 'name', value: 'status' }, direction: 'asc' }

/** Every id in a list, nested items included. */
function idsOf(items: ReadonlyArray<{ id?: string; items?: unknown[]; conditions?: unknown[] }>): string[] {
  return items.flatMap((item) => [
    ...(item.id === undefined ? [] : [item.id]),
    ...idsOf((item.items ?? item.conditions ?? []) as ReadonlyArray<{ id?: string }>),
  ])
}

let builderModule: BuilderModule
let filterModule: FilterModule
let sortModule: SortModule

beforeEach(async () => {
  vi.resetModules()
  builderModule = await import('@/features/workbench/common/config/assertion-builder/builder')
  filterModule = await import('@/features/workbench/common/config/table-transform/filter-block-builder')
  sortModule = await import('@/features/workbench/common/config/table-transform/sort-list-editor')
})

function StatefulBuilder({
  initial,
  onAssertionsChange,
}: Readonly<{ initial: AssertionItem[]; onAssertionsChange: AssertionBuilderProps['onAssertionsChange'] }>) {
  const [assertions, setAssertions] = useState(initial)
  const { AssertionBuilder } = builderModule
  return (
    <AssertionBuilder
      assertions={assertions}
      availableVariables={VARIABLES}
      onAssertionsChange={(next) => {
        setAssertions(next)
        onAssertionsChange(next)
      }}
    />
  )
}

function renderBuilder(initial: AssertionItem[]) {
  const onAssertionsChange = vi.fn<(next: AssertionItem[]) => void>()
  render(<StatefulBuilder initial={initial} onAssertionsChange={onAssertionsChange} />)
  const last = () => onAssertionsChange.mock.calls.at(-1)![0]
  return { user: userEvent.setup(), last }
}

describe('Condition builder ids after a reload (REQ-3.5.1.11)', () => {
  it('gives a new group an id no saved group or row holds', async () => {
    const { user, last } = renderBuilder([SAVED_GROUP])
    expect(screen.getByTestId('assert-group-group-1')).toBeInTheDocument()

    await user.click(screen.getByTestId('assert-add-group'))

    const added = last()[2] as AssertionGroup
    expect(added.type).toBe('group')
    expect(idsOf([SAVED_GROUP])).not.toContain(added.id)
  })

  it('adds a row to the new group only, never to the saved group', async () => {
    const { user, last } = renderBuilder([SAVED_GROUP])
    await user.click(screen.getByTestId('assert-add-group'))
    const newGroupId = (last()[2] as AssertionGroup).id
    expect(newGroupId).not.toBe(SAVED_GROUP.id)

    await user.click(screen.getAllByTestId(`assert-group-add-assertion-${newGroupId}`).at(-1)!)
    await user.click(screen.getAllByTestId(`assert-group-add-literal-${newGroupId}`).at(-1)!)

    const [saved, , added] = last() as [AssertionGroup, unknown, AssertionGroup]
    expect(saved.items).toEqual([savedRow('lit-1')])
    expect(added.items).toHaveLength(1)
    expect(idsOf([SAVED_GROUP])).not.toContain((added.items[0] as LiteralAssertion).id)
  })

  it('keeps the saved group when the new group is deleted', async () => {
    const { user, last } = renderBuilder([SAVED_GROUP])
    await user.click(screen.getByTestId('assert-add-group'))
    const newGroupId = (last()[2] as AssertionGroup).id
    expect(newGroupId).not.toBe(SAVED_GROUP.id)

    await user.click(screen.getAllByTestId(`assert-group-delete-${newGroupId}`).at(-1)!)

    expect(last()).toEqual([SAVED_GROUP])
  })

  it('gives a new literal row an id no saved row holds', async () => {
    const saved = [savedRow('lit-1')]
    const { user, last } = renderBuilder(saved)
    expect(screen.getByTestId('assert-variable-0')).toBeInTheDocument()

    await user.click(screen.getByTestId('assert-add-assertion'))
    await user.click(screen.getByTestId('assert-add-literal'))

    const added = last()[2] as LiteralAssertion
    expect(added.type).toBe('literal')
    expect(idsOf(saved)).not.toContain(added.id)
  })

  it('gives a new expression row an id no saved row holds', async () => {
    const saved = [SAVED_EXPRESSION]
    const { user, last } = renderBuilder(saved)
    expect(screen.getByTestId('assert-expression-icon-0')).toBeInTheDocument()

    await user.click(screen.getByTestId('assert-add-assertion'))
    await user.click(screen.getByTestId('assert-add-expression'))

    const added = last()[2] as { id: string; type: string }
    expect(added.type).toBe('expression')
    expect(idsOf(saved)).not.toContain(added.id)
  })
})

describe('CSV filter and sort ids after a reload (REQ-3.4.1.12, REQ-3.4.1.13)', () => {
  function renderFilters() {
    const onChange = vi.fn<(next: TableFilterBlock[]) => void>()
    const { FilterBlockBuilder } = filterModule
    render(<FilterBlockBuilder filters={[SAVED_FILTER]} columnRefProps={{ hasHeader: true }} onChange={onChange} />)
    return { user: userEvent.setup(), last: () => onChange.mock.calls.at(-1)![0] }
  }

  it('gives a new filter an id no saved filter holds', async () => {
    const { user, last } = renderFilters()
    expect(screen.getByTestId('filter-block-csv-filter-1')).toBeInTheDocument()

    await user.click(screen.getByTestId('filter-add-block'))

    const added = last()[1]
    expect(idsOf([SAVED_FILTER])).not.toContain(added.id)
  })

  it('gives a new filter literal condition an id no saved filter or condition holds', async () => {
    const { user, last } = renderFilters()
    expect(screen.getByTestId('filter-block-csv-filter-1')).toBeInTheDocument()

    await user.click(screen.getByTestId('filter-add-literal-csv-filter-1'))

    const added = last()[0].conditions.at(-1) as { id: string; type: string }
    expect(added.type).toBe('literal')
    expect(idsOf([SAVED_FILTER])).not.toContain(added.id)
  })

  it('gives a new filter expression condition an id no saved filter or condition holds', async () => {
    const { user, last } = renderFilters()
    expect(screen.getByTestId('filter-block-csv-filter-1')).toBeInTheDocument()

    await user.click(screen.getByTestId('filter-add-expression-csv-filter-1'))

    const added = last()[0].conditions.at(-1) as { id: string; type: string }
    expect(added.type).toBe('expression')
    expect(idsOf([SAVED_FILTER])).not.toContain(added.id)
  })

  it('gives a new sort an id no saved sort holds', async () => {
    const onChange = vi.fn<(next: TableSort[]) => void>()
    const { SortListEditor } = sortModule
    render(<SortListEditor sorts={[SAVED_SORT]} columnRefProps={{ hasHeader: true }} onChange={onChange} />)
    expect(screen.getByTestId('sort-row-csv-sort-1')).toBeInTheDocument()

    await userEvent.setup().click(screen.getByTestId('sort-add-button'))

    const added = onChange.mock.calls.at(-1)![0][1]
    expect(added.id).not.toBe(SAVED_SORT.id)
  })
})
