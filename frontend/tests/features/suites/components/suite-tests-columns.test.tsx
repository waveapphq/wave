/** The Tests table of the Suite page: names a screen reader hears. */

import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { DataTable } from '@/components/shared/data-table/data-table'
import { getSuiteTestsViewColumns } from '@/features/suites/components/suite-tests-columns'
import type { SuiteTestEntry } from '@/features/suites/api/types'

const entry = (id: string, name: string): SuiteTestEntry => ({
  id,
  name,
  status: 'passed',
  lastRun: null,
  tags: [],
  createdAt: null,
  updatedAt: null,
})

describe('getSuiteTestsViewColumns', () => {
  it('names the pencil link of each row after its Test (REQ-5.2.1.5, REQ-5.2.1.6)', () => {
    const rows = [entry('t-1', 'Login Flow'), entry('t-2', 'Checkout')]
    render(
      <MemoryRouter>
        <DataTable
          columns={getSuiteTestsViewColumns({ testHref: (id) => `/workbench?editTest=${id}` })}
          data={rows}
          getRowId={(row) => row.id}
        />
      </MemoryRouter>,
    )
    for (const { id, name } of rows) {
      expect(screen.getByRole('link', { name })).toHaveAttribute('href', `/workbench?editTest=${id}`)
      expect(screen.getByRole('link', { name: `Edit ${name}` })).toHaveAttribute('href', `/workbench?editTest=${id}`)
    }
  })
})
