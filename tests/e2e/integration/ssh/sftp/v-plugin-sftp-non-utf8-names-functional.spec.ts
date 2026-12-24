/** V-PLUGIN-SFTP-NON-UTF8-NAMES-FUNCTIONAL: SFTP shows a name that is not UTF-8 as \xNN and acts on it (REQ-3.4.1.8, REQ-4.6.9). */

import { test, expect, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import { ensureEnvironment } from '../../../helpers/config'
import { expectNodeStatus } from '../../../helpers/k8s-run'
import { escapeRegExp, formatEntries } from '../../../helpers/log-reader'
import { removeSpawnedBackends } from '../../../helpers/spawn-backend'
import { deleteTest } from '../../block-settings/file-picker/picker'
import { runTrackedAtDebug, startDebugBackend } from '../../runs/debug-backend'
import {
  entryRows,
  importSftpTest,
  loadSftpFixture,
  newSftpRun,
  out,
  runCleanup,
  runSftpTest,
  sftpLine,
  sftpLines,
  summaryRows,
  type EntryRow,
  type SftpFixture,
} from './sftp-cases'
import type { SessionVariables, WaveTable } from '../../../helpers/fixture-import'

const FIXTURE_FILE = 'fixture-non-utf8-names.json'

const run = newSftpRun('sftp-non-utf8')
const F = run.folder
const N = `${F}/n`
const BOOKEND = `sftp-non-utf8-done-${run.uuid}`

/** The name with byte E9 as WAVE writes it, and the same word in UTF-8; its first letter is escaped for the spelling check. */
const LATIN = '\x63af\\xe9.txt'
const UTF8 = 'café.txt'
const MADE_FOLDER = String.raw`dir\xe9`
const MOVED = String.raw`mv\xe9.txt`

const TEXT = {
  latin: `latin-${run.uuid}`,
  utf8: `utf8-${run.uuid}`,
  deep: `deep-${run.uuid}`,
} as const
const bytes = (text: string): number => Buffer.byteLength(text)
const absoluteTo = (tail: string): RegExp => new RegExp(`^/.*/${escapeRegExp(tail)}$`)

/** The three path rows that carry a character UTF-8 cannot write, by the key their Try/Catch binds. */
const REFUSED = [
  { key: 'path', block: 'Stats bad Path', label: 'Path' },
  { key: 'source', block: 'Download bad Source', label: 'Source' },
  { key: 'destination', block: 'Move bad Destination', label: 'Destination' },
] as const

/** Each bad row resolves to `{N}/x` and then the character, so the character sits one past that text. */
const BAD_COLUMN = `${N}/x`.length + 1
/** A bad row's value as the run log shows it: the character as its typed escape. */
const TYPED_BAD_PATH = String.raw`${N}/x\udce9`

const refusal = (label: string): string =>
  `${label} has a character at line 1, column ${BAD_COLUMN} that cannot be encoded as UTF-8, ` +
  'so nothing was sent to the remote host: remove or replace it'

/** The Blocks that run and pass, by Description. */
const PASSING = [
  'Make the names',
  'List the folder',
  'List with subfolders',
  'List the wildcard matches',
  'Stats by the listed path',
  'Download by the listed path',
  'Read the downloaded file',
  'Download the folder',
  'Read the deep file of the folder',
  'Create a folder by such a name',
  'Move by the listed path',
  'List after the move',
  'Delete by the listed path',
  'Stats of the deleted file',
  'Stats after the refused Move',
  'Remove the spec folder',
  'Stats of the removed folder',
  'Close the SFTP session',
] as const

const createdTests: string[] = []

function nodeId(fixture: SftpFixture, description: string): string {
  const found = fixture.workflow.nodes.filter((node) => node.data.description === description)
  expect(found, `the fixture holds one Block described "${description}"`).toHaveLength(1)
  return found[0].id as string
}

/** The List rows bound to `name`, read by column name; none when List bound no table. */
function listedRows(vars: SessionVariables, name: string): EntryRow[] {
  const table = out(vars, name) as Partial<WaveTable> | null
  const columns = (table?.columns ?? []).map((column) => column.name)
  return (table?.rows ?? []).map(
    (row) => Object.fromEntries(columns.map((column, index) => [column, row[index]])) as unknown as EntryRow,
  )
}

const sorted = <T>(items: readonly T[]): T[] => [...items].sort((a, b) => String(a).localeCompare(String(b)))

/** The stored run behind the Executions page: its Block states and its variables, unwrapped. */
async function storedRun(
  request: APIRequestContext,
  baseUrl: string,
  executionId: string,
): Promise<{ states: Record<string, string>; variables: Record<string, unknown> }> {
  const response = await request.get(`${baseUrl}/executions/history/${executionId}`)
  expect(response.ok(), `GET /executions/history/${executionId}: ${response.status()}`).toBeTruthy()
  const data = ((await response.json()).data ?? {}) as {
    block_states?: Record<string, string>
    variables?: Record<string, unknown>
  }
  const variables = Object.fromEntries(
    Object.entries(data.variables ?? {}).map(([name, held]) => [
      name,
      held !== null && typeof held === 'object' && 'value' in held ? (held as { value: unknown }).value : held,
    ]),
  )
  return { states: data.block_states ?? {}, variables }
}

interface StoredLogEntry {
  message: string
  blockId?: string | null
}

/** Every saved log line of a tracked run, oldest first, read page by page. */
async function storedLog(
  request: APIRequestContext,
  baseUrl: string,
  executionId: string,
): Promise<StoredLogEntry[]> {
  const pages: StoredLogEntry[][] = []
  let before: string | null = null
  do {
    const query: string = before === null ? '' : `&before=${encodeURIComponent(before)}`
    const response = await request.get(`${baseUrl}/executions/${executionId}/logs?limit=1000${query}`)
    expect(response.ok(), `GET /executions/${executionId}/logs: ${response.status()}`).toBeTruthy()
    const data = ((await response.json()).data ?? {}) as { entries?: StoredLogEntry[]; prev_cursor?: string | null }
    pages.unshift(data.entries ?? [])
    before = data.prev_cursor ?? null
  } while (before !== null)
  return pages.flat()
}

test.describe('V-PLUGIN-SFTP-NON-UTF8-NAMES-FUNCTIONAL: names that are not UTF-8 on the SFTP server', () => {
  test.beforeAll(async ({ request }) => {
    await ensureEnvironment(request)
  })

  test.afterEach(async () => {
    await removeSpawnedBackends()
  })

  test.afterAll(async ({ request }) => {
    await runCleanup(request, { account: 'wave', paths: [F] })
    for (const testId of createdTests.splice(0)) await deleteTest(request, testId)
  })

  test('List keeps going and shows the byte as \\xe9, the \\x path reaches the file, and an unwritable path is refused', async ({
    page,
    request,
  }) => {
    test.setTimeout(360_000)
    const fixture = loadSftpFixture(__dirname, FIXTURE_FILE, run)
    const testId = await importSftpTest(page, fixture)
    createdTests.push(testId)

    const { vars, entries } = await runSftpTest(page, testId, BOOKEND)
    const consoleText = formatEntries(entries)

    await test.step('the session command made both names and the subfolder', () => {
      expect(out(vars, 'make_exit'), `make stderr: ${String(out(vars, 'make_stderr'))}`).toBe(0)
    })

    await test.step('List keeps going and shows the byte as \\xe9 beside the UTF-8 name', () => {
      const rows = listedRows(vars, 'plain_entries')
      expect(sorted(rows.map(({ name, path, type, size }) => [name, path, type, size].join('|'))), consoleText).toEqual(
        sorted([
          [LATIN, `${N}/${LATIN}`, 'file', bytes(TEXT.latin)].join('|'),
          [UTF8, `${N}/${UTF8}`, 'file', bytes(TEXT.utf8)].join('|'),
          ['sub', `${N}/sub`, 'folder', 0].join('|'),
        ]),
      )
      expect(out(vars, 'plain_count'), 'Count').toBe(3)
      entryRows(vars, 'plain_entries') // the Entries columns keep their declared types
      expect(out(vars, 'plain_success')).toBe(true)
      expect(sftpLines(entries, 'List the folder'), consoleText).toEqual([sftpLine.listed(3, N)])
    })

    await test.step('List with Include subfolders and a wildcard keep going over the name', () => {
      expect(sorted(entryRows(vars, 'deep_entries').map((row) => row.path)), consoleText).toEqual(
        sorted([`${N}/${LATIN}`, `${N}/${UTF8}`, `${N}/sub`, `${N}/sub/${LATIN}`]),
      )
      expect(out(vars, 'deep_count'), 'Count').toBe(4)
      expect(sorted(entryRows(vars, 'wild_entries').map((row) => row.name)), consoleText).toEqual(sorted([LATIN, UTF8]))
      expect(out(vars, 'wild_count'), 'Count').toBe(2)
      expect(sftpLines(entries, 'List the wildcard matches'), consoleText).toEqual([sftpLine.listed(2, `${N}/\x63af*`)])
    })

    await test.step('Stats by the listed path reports that file', () => {
      expect(out(vars, 'st_exists'), 'Exists').toBe(true)
      expect(out(vars, 'st_type'), 'Type').toBe('file')
      expect(out(vars, 'st_size'), 'Size').toBe(bytes(TEXT.latin))
      expect(sftpLines(entries, 'Stats by the listed path'), consoleText).toEqual([sftpLine.stats(`${N}/${LATIN}`)])
    })

    await test.step('Download by the listed path lands the file under its own bytes', () => {
      const rows = summaryRows(vars, 'dl_summary')
      expect(rows.map((row) => [row.source, row.size]), consoleText).toEqual([[`${N}/${LATIN}`, bytes(TEXT.latin)]])
      expect(rows[0].destination).toMatch(absoluteTo(`nu-file/${LATIN}`))
      expect(out(vars, 'dl_success')).toBe(true)
      expect(sftpLines(entries, 'Download by the listed path'), consoleText).toEqual([
        sftpLine.saved(`nu-file/${LATIN}`, rows[0].destination, rows[0].size),
        sftpLine.downloaded(1, bytes(TEXT.latin), `${N}/${LATIN}`, 'artifact://nu-file/'),
      ])
      expect(out(vars, 'dl_content'), 'File I/O reads it back by the same path').toBe(TEXT.latin)
    })

    await test.step('Download of the folder lands it whole, its rows in the \\x form', () => {
      const rows = summaryRows(vars, 'tree_summary')
      const expected = [
        { source: `${N}/${LATIN}`, relative: `nu-tree/n/${LATIN}`, size: bytes(TEXT.latin) },
        { source: `${N}/${UTF8}`, relative: `nu-tree/n/${UTF8}`, size: bytes(TEXT.utf8) },
        { source: `${N}/sub/${LATIN}`, relative: `nu-tree/n/sub/${LATIN}`, size: bytes(TEXT.deep) },
      ]
      expect(sorted(rows.map((row) => `${row.source}|${row.size}`)), consoleText).toEqual(
        sorted(expected.map((file) => `${file.source}|${file.size}`)),
      )
      for (const file of expected) {
        const row = rows.find((entry) => entry.source === file.source)!
        expect(row.destination, file.source).toMatch(absoluteTo(file.relative))
      }
      expect(out(vars, 'tree_success')).toBe(true)
      expect(out(vars, 'tree_content'), 'the deep file landed under its own bytes').toBe(TEXT.deep)
    })

    await test.step('Create folder, Move and Delete act on the \\x path', () => {
      expect(out(vars, 'mk_success'), 'Create folder').toBe(true)
      expect(sftpLines(entries, 'Create a folder by such a name'), consoleText).toEqual([
        sftpLine.createdFolder(`${N}/${MADE_FOLDER}`),
      ])
      expect(out(vars, 'mv_success'), 'Move').toBe(true)
      const after = entryRows(vars, 'after_entries').map(({ name, type }) => `${name}|${type}`)
      expect(sorted(after), consoleText).toEqual(
        sorted([`${MADE_FOLDER}|folder`, `${MOVED}|file`, `${UTF8}|file`, 'sub|folder']),
      )
      expect(out(vars, 'after_count'), 'Count').toBe(4)
      expect(out(vars, 'del_success'), 'Delete').toBe(true)
      expect(sftpLines(entries, 'Delete by the listed path'), consoleText).toEqual([sftpLine.deleted(`${N}/${MOVED}`)])
      expect(out(vars, 'del_gone_exists'), 'the deleted file is gone').toBe(false)
    })

    for (const leg of REFUSED) {
      await test.step(`${leg.label}: a character UTF-8 cannot write fails the Block before anything is sent`, async () => {
        expect(out(vars, `${leg.key}_caught`), `${leg.key} was caught`).toBe(true)
        const error = out(vars, `${leg.key}_error`) as Record<string, unknown>
        expect(error.message, consoleText).toBe(refusal(leg.label))
        expect(error.node, 'the error names the Block by its Name').toBe(leg.block)
        await expectNodeStatus(page, nodeId(fixture, leg.block), 'failed')
      })
    }

    await test.step('the refused Move left its source in place, and the Finally path removed the folder', async () => {
      expect(out(vars, 'kept_exists'), 'the Move with the bad Destination moved nothing').toBe(true)
      expect(out(vars, 'remove_exit'), 'the Finally path removed the folder').toBe(0)
      expect(out(vars, 'gone_exists'), 'the spec folder is gone').toBe(false)
      expect(out(vars, 'nu_caught'), 'the Try path raised nothing').toBe(false)
      for (const description of PASSING) await expectNodeStatus(page, nodeId(fixture, description), 'success')
    })

    await test.step('the run opened in Executions keeps its Block states, its variables and its DEBUG lines', async () => {
      const backend = await startDebugBackend(request)
      const { executionId, verdict } = await runTrackedAtDebug(request, backend, fixture, 180_000)
      const stored = await storedRun(request, backend.baseUrl, executionId)
      expect(verdict, JSON.stringify(stored.states)).toBe('passed')
      for (const description of PASSING) {
        expect(stored.states[nodeId(fixture, description)], `${description}. ${JSON.stringify(stored.states)}`).toBe('passed')
      }
      for (const leg of REFUSED) {
        expect(stored.states[nodeId(fixture, leg.block)], leg.block).toBe('failed')
      }
      const listed = stored.variables.plain_entries as { rows?: unknown[][] }
      expect(sorted((listed?.rows ?? []).map((row) => String(row[0]))), JSON.stringify(listed)).toEqual(
        sorted([LATIN, UTF8, 'sub']),
      )

      const log = await storedLog(request, backend.baseUrl, executionId)
      for (const leg of REFUSED) {
        expect(stored.variables[`${leg.key}_caught`], `${leg.key} was caught in the tracked run`).toBe(true)
        const error = stored.variables[`${leg.key}_error`] as Record<string, unknown>
        expect(error?.message, `${leg.block}: ${JSON.stringify(error)}`).toBe(refusal(leg.label))
        const inputs = log.filter(
          (entry) => entry.blockId === nodeId(fixture, leg.block) && entry.message.startsWith('Inputs: '),
        )
        expect(
          inputs.map((entry) => entry.message.includes(TYPED_BAD_PATH)),
          `${leg.block}: the saved log shows the character as typed. ${JSON.stringify(inputs)}`,
        ).toEqual([true])
      }
    })
  })
})
