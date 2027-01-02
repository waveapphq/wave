// The selection the environments table hands to the page, and its column toggles.
import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import type { RowSelectionState, Updater } from '@tanstack/react-table'
import type { SectionError } from '@/features/settings/components/section-error'
import type { SettingsSectionHeader } from '@/features/settings/components/settings-section-header'

// The shared Settings header and section error render as they are; each render is recorded.
const shared = vi.hoisted(() => ({ sectionError: vi.fn(), header: vi.fn() }))
vi.mock('@/features/settings/components/section-error', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/settings/components/section-error')>()
  return {
    ...actual,
    SectionError: (props: ComponentProps<typeof SectionError>) => {
      shared.sectionError(props)
      return <actual.SectionError {...props} />
    },
  }
})
vi.mock('@/features/settings/components/settings-section-header', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/settings/components/settings-section-header')>()
  return {
    ...actual,
    SettingsSectionHeader: (props: ComponentProps<typeof SettingsSectionHeader>) => {
      shared.header(props)
      return <actual.SettingsSectionHeader {...props} />
    },
  }
})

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
      onColumnToggle={vi.fn()}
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
  it('hands a column toggle to the page', async () => {
    const onColumnToggle = vi.fn()
    renderTab({ visibleColumns: ['tags'], onColumnToggle })

    fireEvent.click(screen.getByRole('button', { name: /columns/i }))
    const column = await screen.findByRole('menuitemcheckbox', { name: 'Tags' })
    expect(column).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(column)

    expect(onColumnToggle).toHaveBeenCalledExactlyOnceWith('tags', false)
  })
})

function renderFailedTab(onRetry: () => void) {
  render(
    <EnvironmentsTab
      environments={[]}
      pageInfo={{ currentPage: 1, pageSize: 20, totalItems: 0, totalPages: 0 }}
      loading={false}
      settled
      error="Environments store unreachable"
      onEdit={vi.fn()}
      onDelete={vi.fn()}
      onDuplicate={vi.fn()}
      onCreate={vi.fn()}
      onPageChange={vi.fn()}
      onPageSizeChange={vi.fn()}
      onSearch={vi.fn()}
      onRetry={onRetry}
      onColumnToggle={vi.fn()}
    />,
  )
}

describe('EnvironmentsTab - the header and a failed load (SETTINGS-18, LIST-5)', () => {
  it('shows the shared section error with the reason and Try Again under the kept header', () => {
    const onRetry = vi.fn()
    renderFailedTab(onRetry)

    const error = screen.getByTestId('environments-error')
    expect(error).toHaveAttribute('role', 'alert')
    expect(error).toHaveTextContent('Environments store unreachable')
    expect(shared.sectionError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Environments store unreachable', 'data-testid': 'environments-error' }),
    )
    fireEvent.click(within(error).getByRole('button', { name: 'Try Again' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('heading', { level: 2, name: 'Environments' })).toBeInTheDocument()
    expect(screen.getByText('Manage environment names used across profiles')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New Environment' })).toBeInTheDocument()
  })

  it('draws its title with the shared Settings header, subtitle included', () => {
    renderTab()
    expect(screen.getByRole('heading', { level: 2, name: 'Environments' })).toBeInTheDocument()

    expect(shared.header).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Environments', subtitle: 'Manage environment names used across profiles' }),
    )
  })
})
