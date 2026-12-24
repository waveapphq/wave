/** The Suites table of the Regression page: names a screen reader hears. */

import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { DataTable } from '@/components/shared/data-table/data-table'
import { getRegressionSuitesViewColumns } from '@/features/regressions/components/regression-suites-columns'
import type { RegressionSuiteEntry } from '@/features/regressions/api/types'

const entry = (id: string, name: string): RegressionSuiteEntry => ({
  id,
  name,
  description: null,
  status: 'passed',
  lastRun: null,
  tags: [],
  testsCount: 1,
  avgDuration: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
})

describe('getRegressionSuitesViewColumns', () => {
  it('names the pencil link of each row after its Suite (REQ-5.2.1.5, REQ-5.2.1.6)', () => {
    const rows = [entry('s-1', 'Smoke Suite'), entry('s-2', 'Payments Suite')]
    render(
      <MemoryRouter>
        <DataTable
          columns={getRegressionSuitesViewColumns({ suiteHref: (id) => `/suites/${id}` })}
          data={rows}
          getRowId={(row) => row.id}
        />
      </MemoryRouter>,
    )
    for (const { id, name } of rows) {
      expect(screen.getByRole('link', { name })).toHaveAttribute('href', `/suites/${id}`)
      expect(screen.getByRole('link', { name: `Edit ${name}` })).toHaveAttribute('href', `/suites/${id}`)
    }
  })
})
