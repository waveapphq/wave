// The selection the environments table hands to the page, and its column toggles.
import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { RowSelectionState, Updater } from '@tanstack/react-table'

const table = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }))
vi.mock('@/components/shared/data-table/data-table', () => ({
  DataTable: (props: Record<string, unknown>) => {
    table.props = props
    return null
  },
}))

import { EnvironmentsTab, type EnvironmentsTabProps } from '@/features/settings/page/environments-tab'

function renderTab(props: Partial<EnvironmentsTabProps> = {}) {
  render(
    <EnvironmentsTab
      environments={[{ id: 'env-1', name: 'Production' }, { id: 'env-2', name: 'Staging' }] as never}
      pageInfo={{ currentPage: 1, pageSize: 20, totalItems: 2, totalPages: 1 }}
      loading={false}
      settled
      onEdit={vi.fn()}
      onDelete={vi.fn()}
      onDuplicate={vi.fn()}
      onCreate={vi.fn()}
      onPageChange={vi.fn()}
      onPageSizeChange={vi.fn()}
      onSearch={vi.fn()}
      onRetry={vi.fn()}
      selectionModeActive
      selectedIds={['env-1']}
      {...props}
    />,
  )
  expect(table.props!.rowSelection).toEqual({ 'env-1': true })
  return table.props!.onRowSelectionChange as (change: Updater<RowSelectionState>) => void
}

describe('EnvironmentsTab - the selection', () => {
  it.each<[string, Updater<RowSelectionState>]>([
    ['a value', { 'env-1': false, 'env-2': true }],
    ['an updater', (prev) => ({ ...prev, 'env-1': false, 'env-2': true })],
  ])('takes the selection the table hands over as %s', (_form, change) => {
    const onSelectionChange = vi.fn()

    renderTab({ onSelectionChange })(change)

    expect(onSelectionChange).toHaveBeenCalledExactlyOnceWith(['env-2'])
  })

  it('ignores a selection nobody listens to', () => {
    const change = renderTab()

    expect(change({ 'env-2': true })).toBeUndefined()
  })
})

describe('EnvironmentsTab - the columns', () => {
  it('leaves the columns as they are when nobody listens to a toggle', async () => {
    renderTab({ visibleColumns: ['tags'] })

    fireEvent.click(screen.getByRole('button', { name: /columns/i }))
    const column = await screen.findByRole('menuitemcheckbox', { name: 'Tags' })
    expect(column).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(column)

    expect(screen.getByRole('menuitemcheckbox', { name: 'Tags' })).toHaveAttribute('aria-checked', 'true')
  })
})
