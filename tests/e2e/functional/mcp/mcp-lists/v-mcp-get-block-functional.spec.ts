/** V-MCP-GET-BLOCK-FUNCTIONAL: get_block serves the field-relative ceiling, the parser query outputs, the Wait Until defaults and the \xNN path rows (REQ-3.4.2.2, REQ-3.5.4.3, REQ-5.2.7.3, REQ-5.2.7.8, REQ-4.6.9). */

import { test, expect } from '../../../helpers/playwright-fixtures'
import { enableMcpUntilRestart, resetMcpSettings } from '../../../helpers/mcp'
import { resetOwnership } from '../../../helpers/ownership'
import { MCP_PORT, callMcp, objectOf } from './list-client'

type Entry = Record<string, any>

const BY_REPLIES = { field: 'pass_when', values: ['min_replies'] }
const INDIVIDUAL = { field: 'output_mode', values: ['individual'] }
const COMBINED = { field: 'output_mode', values: ['combined'] }
const PARSERS = ['json-parser', 'xml-parser']

function block(id: string): Entry {
  return objectOf(callMcp('get_block', { block_id: id }), 'get_block')
}

const HEX_SENTENCE = 'A name byte that is not UTF-8 shows as \\xNN, and \\xNN here reads back as that byte.'

/** The description a row shows under one choice of its gating field, or its base one (null). */
function described(row: Entry, choice: string | null): string {
  if (choice === null) return row.description as string
  const variant = ((row.description_when ?? []) as Entry[]).find((item) =>
    (item.when as Entry[]).some((gate) => (gate.values as string[]).includes(choice)),
  )
  expect(variant, `${row.name} has a description for ${choice}`).toBeTruthy()
  return variant!.description as string
}

function named(list: Entry[] | undefined, name: string): Entry {
  const found = (list ?? []).find((item) => item.name === name)
  expect(found, `'${name}' among ${(list ?? []).map((item) => item.name).join(', ')}`).toBeTruthy()
  return found as Entry
}

test.describe('V-MCP-GET-BLOCK-FUNCTIONAL: get_block serves the new parameter and output keys', () => {
  test.beforeEach(async ({ page, request }) => {
    await resetOwnership(request)
    await enableMcpUntilRestart(page, MCP_PORT)
  })

  test.afterEach(async ({ page, request }) => {
    await resetOwnership(request)
    await resetMcpSettings(page)
  })

  test('Ping, JSON Parser and XML Parser declare their new keys', async () => {
    const ping = block('ping')

    await test.step('1. ping min_replies is capped by count', () => {
      const minReplies = named(ping.parameters, 'min_replies')
      expect(minReplies.maximum_field).toBe('count')
      expect(minReplies.minimum).toBe(1)
      expect(minReplies.required_when).toEqual(BY_REPLIES)
      expect(minReplies.show_when).toEqual(BY_REPLIES)
      expect('maximum' in minReplies, 'the ceiling is the other setting, not a fixed maximum').toBe(false)
      expect(named(ping.parameters, 'count').maximum_field, 'Count itself has no field ceiling').toBeUndefined()
    })

    for (const id of PARSERS) {
      const parser = block(id)
      await test.step(`2. ${id} queries declare outputs in individual mode`, () => {
        const queries = named(parser.parameters, 'queries')
        expect(queries.declares_outputs).toBe(true)
        expect(queries.declares_outputs_when).toEqual(INDIVIDUAL)
      })
      await test.step(`3. ${id} results is an output in combined mode only`, () => {
        expect(named(parser.output_schema, 'results').show_when).toEqual(COMBINED)
        expect(named(parser.output_schema, 'success').show_when).toBeUndefined()
        expect(named(parser.output_schema, 'errors').show_when).toBeUndefined()
      })
    }

    await test.step('4. list_blocks serves the same entries', () => {
      const catalog = objectOf(callMcp('list_blocks'), 'list_blocks').blocks as Entry[]
      for (const id of ['ping', ...PARSERS]) {
        expect(catalog.find((entry) => entry.id === id), `${id} in list_blocks`).toEqual(block(id))
      }
    })
  })

  test('Wait Until: Fail Current Scope defaults to true', () => {
    const wait = block('wait-until')
    expect(named(wait.parameter_schema, 'fail_current_scope').default).toBe(true)
  })

  test('SFTP, File I/O and K8s Copy path rows that read \\xNN say so; the other path rows do not', () => {
    const cases: Array<[string, Entry, Array<[string, string | null]>, Array<[string, string | null]>]> = [
      [
        'sftp',
        block('sftp'),
        [
          ['source', 'download'],
          ['source', 'move'],
          ['destination', 'move'],
          ['path', null],
          ['path', 'stats'],
          ['path', 'delete'],
          ['path', 'create_folder'],
        ],
        [
          ['source', null],
          ['destination', null],
          ['destination', 'download'],
        ],
      ],
      ['file-io', block('file-io'), [['path', null], ['source', null], ['destination', null]], []],
      [
        'k8s-copy',
        block('k8s-copy'),
        [
          ['source_path', null],
          ['target_path', null],
        ],
        [
          ['source_path', 'to_pod'],
          ['target_path', 'to_pod'],
        ],
      ],
    ]
    for (const [id, entry, reading, plain] of cases) {
      for (const [name, choice] of reading) {
        expect(described(named(entry.parameters, name), choice), `${id} ${name} ${choice ?? 'base'}`).toContain(
          HEX_SENTENCE,
        )
      }
      for (const [name, choice] of plain) {
        expect(described(named(entry.parameters, name), choice), `${id} ${name} ${choice ?? 'base'}`).not.toContain(
          '\\xNN',
        )
      }
    }
  })
})
