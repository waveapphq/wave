// @vitest-environment node

// The run check shares the sheet's required rule: an Oracle dsn waives Host, Port, Database (REQ-3.4.1.19).

import { describe, it, expect } from 'vitest'

import { computeNodeIssues } from '@/features/workbench/lib/validation/compute-node-issues'

const DSN = '(DESCRIPTION=(ADDRESS=(PROTOCOL=TCPS)(HOST=db.lab)(PORT=2484))(CONNECT_DATA=(SERVICE_NAME=FREEPDB1)))'

function requiredIssues(values: Record<string, unknown>): { paramName?: string; message: string }[] {
  const node = {
    id: 'sql-1',
    type: 'workflowNode',
    position: { x: 0, y: 0 },
    data: {
      elementType: 'sql-client',
      nodeType: 'plugin',
      version: '1.0.0',
      label: 'SQL',
      config: { values },
    },
  }
  const issues = computeNodeIssues([node], []).get('sql-1') ?? []
  return issues
    .filter((issue) => issue.code === 'REQUIRED_PARAM_MISSING' || issue.code === 'REQUIRED_PARAM_EMPTY')
    .map(({ paramName, message }) => ({ paramName, message }))
}

const ORACLE_ROWS = { database_type: 'oracle', username: 'wave', sql: 'select 1 from dual' }

describe('an Oracle SQL block with no Host or Database', () => {
  it('names Host and Database missing without a dsn', () => {
    expect(requiredIssues(ORACLE_ROWS)).toEqual([
      { paramName: 'host', message: "Required parameter 'host' is missing" },
      { paramName: 'database', message: "Required parameter 'database' is missing" },
    ])
  })

  it('is complete once Driver options holds a dsn', () => {
    expect(requiredIssues({ ...ORACLE_ROWS, host: 'db.lab', database: 'FREEPDB1' })).toEqual([])

    expect(requiredIssues({ ...ORACLE_ROWS, driver_options: { dsn: DSN } })).toEqual([])
  })

  it('is complete with a blank Host and Database and a dsn', () => {
    expect(requiredIssues({ ...ORACLE_ROWS, host: '', database: ' ', driver_options: { dsn: DSN } })).toEqual([])
  })

  it('still names Username missing with a dsn', () => {
    expect(requiredIssues({ database_type: 'oracle', sql: 'select 1 from dual', driver_options: { dsn: DSN } })).toEqual([
      { paramName: 'username', message: "Required parameter 'username' is missing" },
    ])
  })

  it('names Host and Database missing with a blank dsn', () => {
    expect(requiredIssues({ ...ORACLE_ROWS, driver_options: { dsn: '  ' } })).toEqual([
      { paramName: 'host', message: "Required parameter 'host' is missing" },
      { paramName: 'database', message: "Required parameter 'database' is missing" },
    ])
  })
})

describe('a PostgreSQL SQL block with a dsn Driver option', () => {
  it('still names Host and Database missing', () => {
    expect(
      requiredIssues({ database_type: 'postgresql', username: 'wave', sql: 'select 1', driver_options: { dsn: DSN } }),
    ).toEqual([
      { paramName: 'host', message: "Required parameter 'host' is missing" },
      { paramName: 'database', message: "Required parameter 'database' is missing" },
    ])
  })
})
