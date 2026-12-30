/** V-MCP-GET-BLOCK-FUNCTIONAL: get_block serves the field-relative ceiling, the parser query outputs, the Wait Until defaults, the \xNN path rows, the path help and the SQL dsn waiver (REQ-3.4.2.2, REQ-3.5.4.3, REQ-5.2.7.3, REQ-5.2.7.8, REQ-4.6.9, REQ-3.4.3.12, REQ-3.4.1.6). */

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

const K8S_COPY_DESCRIPTION =
  'Copies a file or a directory between a pod and the WAVE host over the exec channel, the way kubectl cp does. ' +
  "The path outside the pod is the run's artifacts or an absolute or relative path where the block runs; " +
  'directories are copied whole.'
const K8S_DIRECTION = 'Which way the file moves: out of the pod onto the WAVE host, or from the WAVE host into the pod.'
const K8S_SOURCE_TO_POD =
  'The file or directory on the WAVE host to copy: an artifact path, or an absolute or relative path where the block runs.'
const K8S_TARGET_FROM_POD =
  'Where to put it on the WAVE host: an artifact path, or an absolute or relative path where the block runs. ' +
  HEX_SENTENCE

const SFTP_DELETE_PATH =
  'File or folder on the server to delete; a folder goes with everything inside it, and *, ? and [...] delete ' +
  "every match. A path that names the account's home, a folder above it or the server root (such as empty, ., " +
  '.., ~ or /) is refused. ' +
  HEX_SENTENCE
const SFTP_MOVE_SOURCE =
  "File or folder on the server to move or rename. A path that names the account's home, a folder above it or " +
  'the server root is refused. ' +
  HEX_SENTENCE

const RELATIVE_FROM_HOME = 'a relative path starts at the home folder of the account the block runs as'
const ONLY_CERTIFICATE = 'it is the only certificate this block trusts'
/** The three TLS rows, each with the start of its help. */
const TLS_ROWS: Array<[string, RegExp]> = [
  ['ca_cert', /^CA certificate\b/],
  ['client_cert', /^Client certificate for mutual TLS\b/],
  ['client_key', /^Private key for the client certificate\b/],
]
const TLS_FORMS = ['a path', 'testdata://', 'artifact://']
const TLS_BLOCKS = ['http-client', 'sql-client', 'opensearch']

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

  test('K8s Copy says WAVE host where it means the machine and the path outside the pod', () => {
    const copy = block('k8s-copy')
    expect(described(named(copy.parameters, 'direction'), null)).toBe(K8S_DIRECTION)
    expect(described(named(copy.parameters, 'source_path'), 'to_pod')).toBe(K8S_SOURCE_TO_POD)
    expect(described(named(copy.parameters, 'target_path'), null)).toBe(K8S_TARGET_FROM_POD)
    expect(copy.description).toBe(K8S_COPY_DESCRIPTION)
    expect(JSON.stringify(copy), 'no K8s Copy text says WAVE side').not.toContain('WAVE side')
  })

  test('HTTP, SQL and OpenSearch TLS rows name the three file forms and say a relative path starts at home', () => {
    for (const id of TLS_BLOCKS) {
      const entry = block(id)
      for (const [name, start] of TLS_ROWS) {
        const help = described(named(entry.parameters, name), null)
        for (const form of TLS_FORMS) expect(help, `${id} ${name}`).toContain(form)
        expect(help, `${id} ${name}`).toMatch(start)
        expect(help, `${id} ${name}`).toContain(RELATIVE_FROM_HOME)
        expect(help.includes(ONLY_CERTIFICATE), `${id} ${name}: only the CA says it stands alone`).toBe(name === 'ca_cert')
      }
    }
  })

  test('SFTP Delete Path and Move Source name the paths they refuse', () => {
    const sftp = block('sftp')
    expect(described(named(sftp.parameters, 'path'), 'delete')).toBe(SFTP_DELETE_PATH)
    expect(described(named(sftp.parameters, 'source'), 'move')).toBe(SFTP_MOVE_SOURCE)
  })

  test('SQL Host and Database carry the rule that a dsn in Driver options waives them; Username does not', () => {
    const sql = block('sql-client')
    // The rule's own keys, without the help texts that may name the same words.
    const ruleOf = (name: string): string => {
      const rule: Entry = { ...named(sql.parameters, name) }
      delete rule.description
      delete rule.description_when
      return JSON.stringify(rule)
    }
    for (const name of ['host', 'database']) {
      expect(ruleOf(name), `${name} names the Driver options row`).toContain('"driver_options"')
      expect(ruleOf(name), `${name} names the dsn key`).toContain('"dsn"')
    }
    expect(ruleOf('username'), 'a dsn never waives Username').not.toContain('"dsn"')
    expect(ruleOf('username'), 'Username names no waiving row').not.toContain('"driver_options"')
  })
})
