// @vitest-environment node

/** File path rows across every Block: empty field hints and the plain-text lock (REQ-3.4.2.2, REQ-3.4.3.12). */

import { describe, it, expect } from 'vitest'
import { PLUGIN_INPUTS, getInputParams } from '@/features/workbench/lib/node-parameters'
import { type InputParam } from '@/features/workbench/lib/node-parameters/types'

const READ_HINT = 'testdata://…, artifact://…, or a path'
const WRITE_HINT = 'artifact://…, or a path'

const HELM_BLOCKS = ['helm-install', 'helm-upgrade', 'helm-rollback', 'helm-uninstall', 'helm-test', 'helm-status']

interface Gate {
  field: string
  value: string
}

interface RowCase {
  block: string
  name: string
  gate?: Gate
}

function op(value: string): Gate {
  return { field: 'operation', value }
}

function gateConditions(row: InputParam): { field: string; values: string[] }[] {
  return [...(row.showWhen ? [row.showWhen] : []), ...(row.showWhenAll ?? [])]
}

/** The one row of a Block with this wire name that shows under the gate. */
function rowOf({ block, name, gate }: RowCase): InputParam {
  const named = (getInputParams(block) ?? []).filter((p) => p.name === name)
  const matching = gate
    ? named.filter((p) => gateConditions(p).some((c) => c.field === gate.field && c.values.includes(gate.value)))
    : named
  expect(matching, `${block}.${name} ${gate ? `${gate.field}=${gate.value}` : ''}`).toHaveLength(1)
  return matching[0]
}

function label(c: RowCase): string {
  return `${c.block} ${c.name}${c.gate ? ` (${c.gate.field} ${c.gate.value})` : ''}`
}

const READ_ROWS: RowCase[] = [
  { block: 'file-io', name: 'path', gate: op('read') },
  { block: 'file-io', name: 'path', gate: op('stats') },
  { block: 'file-io', name: 'path', gate: op('list') },
  { block: 'file-io', name: 'source', gate: op('copy') },
  { block: 'excel-parser', name: 'workbook', gate: op('read') },
  { block: 'sql-client', name: 'file', gate: { field: 'database_type', value: 'sqlite' } },
  { block: 'sql-client', name: 'sql_file' },
  { block: 'netcat', name: 'file' },
  { block: 'python', name: 'script_file' },
  { block: 'shell-script', name: 'script_file' },
  { block: 'http-client', name: 'file_source' },
  { block: 'k8s-copy', name: 'source_path', gate: { field: 'direction', value: 'to_pod' } },
  { block: 'sftp', name: 'source', gate: op('upload') },
]

const WRITE_ROWS: RowCase[] = [
  { block: 'file-io', name: 'path', gate: op('write') },
  { block: 'file-io', name: 'path', gate: op('delete') },
  { block: 'file-io', name: 'path', gate: op('create_folder') },
  { block: 'file-io', name: 'source', gate: op('move') },
  { block: 'file-io', name: 'destination', gate: op('copy') },
  { block: 'file-io', name: 'destination', gate: op('move') },
  { block: 'excel-parser', name: 'workbook', gate: op('write') },
  { block: 'k8s-copy', name: 'target_path', gate: { field: 'direction', value: 'from_pod' } },
]

/** Rows whose empty value means something keep their own hint, or none. */
const OWN_HINT_ROWS: [RowCase, string | undefined][] = [
  [{ block: 'shell-script', name: 'working_dir' }, 'System temp folder'],
  [{ block: 'shell-exec', name: 'working_dir' }, 'System temp folder'],
  [{ block: 'python', name: 'working_dir' }, 'System temp folder'],
  [{ block: 'http-client', name: 'file_path' }, undefined],
  [{ block: 'sftp', name: 'destination', gate: op('download') }, undefined],
  [{ block: 'helm-install', name: 'chart' }, 'nginx'],
  [{ block: 'helm-install', name: 'helm_path' }, 'helm'],
  [{ block: 'sql-client', name: 'table' }, undefined],
]

const PLAIN_PATH_ROWS: RowCase[] = [
  { block: 'python', name: 'script_file' },
  { block: 'shell-script', name: 'script_file' },
  { block: 'sql-client', name: 'sql_file' },
  { block: 'sql-client', name: 'file', gate: { field: 'database_type', value: 'sqlite' } },
  { block: 'k8s-copy', name: 'source_path', gate: { field: 'direction', value: 'to_pod' } },
  { block: 'k8s-copy', name: 'target_path', gate: { field: 'direction', value: 'from_pod' } },
  { block: 'helm-install', name: 'chart' },
  { block: 'helm-upgrade', name: 'chart' },
  ...HELM_BLOCKS.map((block) => ({ block, name: 'helm_path' })),
  { block: 'shell-script', name: 'working_dir' },
  { block: 'shell-exec', name: 'working_dir' },
  { block: 'python', name: 'working_dir' },
]

describe('empty file field hint (REQ-3.4.2.2)', () => {
  it.each(READ_ROWS.map((c) => [label(c), c] as const))('hints the read forms on %s', (_, c) => {
    expect(rowOf(c).placeholder).toBe(READ_HINT)
  })

  it.each(WRITE_ROWS.map((c) => [label(c), c] as const))('hints the write forms on %s', (_, c) => {
    expect(rowOf(c).placeholder).toBe(WRITE_HINT)
  })

  it.each(OWN_HINT_ROWS.map(([c, hint]) => [label(c), c, hint] as const))(
    'keeps its own hint on %s, whose empty value means something',
    (_, c, hint) => {
      expect(rowOf(c).placeholder).toBe(hint)
    },
  )

  it('shows the read or write hint on no row outside those lists', () => {
    const listed = new Set([...READ_ROWS, ...WRITE_ROWS].map(rowOf))
    const stray = Object.entries(PLUGIN_INPUTS).flatMap(([block, rows]) =>
      rows
        .filter((p) => !listed.has(p) && (p.placeholder === READ_HINT || p.placeholder === WRITE_HINT))
        .map((p) => `${block}.${p.name}`),
    )

    expect(stray).toEqual([])
  })

  it('names /abs/path in no hint and no help of any Block', () => {
    const holders = Object.entries(PLUGIN_INPUTS).flatMap(([block, rows]) =>
      rows
        .filter((p) => `${p.placeholder ?? ''} ${p.description ?? ''}`.includes('/abs/path'))
        .map((p) => `${block}.${p.name}`),
    )

    expect(holders).toEqual([])
  })
})

describe('plain path rows (REQ-3.4.2.2)', () => {
  it.each(PLAIN_PATH_ROWS.map((c) => [label(c), c] as const))(
    'locks %s to plain text, so its Edit value sheet shows no Format control',
    (_, c) => {
      expect(rowOf(c).allowedFormats).toEqual(['plain'])
    },
  )
})
