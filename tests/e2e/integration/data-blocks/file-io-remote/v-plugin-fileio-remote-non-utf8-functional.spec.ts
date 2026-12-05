/** V-PLUGIN-FILEIO-REMOTE-NON-UTF8-FUNCTIONAL: File I/O on a remote host shows a name that is not UTF-8 as \xNN and acts on it (REQ-3.4.1.10, REQ-4.6.9). */

import fs from 'fs'
import path from 'path'
import { randomUUID } from 'node:crypto'
import { test, expect } from '../../../helpers/playwright-fixtures'
import { getActiveSessionId, importValidateAndNavigate } from '../../../helpers/fixture-import'
import { validateTest } from '../../../helpers/fn-seed'
import { expectNodeStatus, expectNodesSuccess, finishRun, startRun } from '../../../helpers/k8s-run'
import { BACKEND_URL, SSH_FIXTURE_HOST_SENTINEL, SSH_MAIN_PORT } from '../../../helpers/config'

type Json = Record<string, any>
type WaveTable = { columns: Array<{ name: string; type: string }>; rows: unknown[][] }

const FIXTURE_FILE = 'non-utf8.fixture.json'
const BOOKEND = 'fileio-remote-non-utf8-done'

/** The name with byte E9 as WAVE writes it, and the same word in UTF-8; its first letter is escaped for the spelling check. */
const LATIN = '\x63af\\xe9.txt'
const UTF8 = 'café.txt'
const MOVED = String.raw`moved\xe9.txt`

let createdTestId: string | null = null

/** Load the fixture with this run's folder and file texts in place of its placeholders. */
function loadFixture(tokens: Record<string, string>): Json {
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk)
    if (node && typeof node === 'object') {
      return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, walk(value)]))
    }
    if (typeof node !== 'string') return node
    return Object.entries(tokens).reduce((text, [token, value]) => text.replaceAll(token, value), node)
  }
  const fixture = walk(JSON.parse(fs.readFileSync(path.resolve(__dirname, FIXTURE_FILE), 'utf-8'))) as Json
  expect(JSON.stringify(fixture), 'every placeholder is filled in').not.toMatch(/__[A-Z0-9]+__/)
  return fixture
}

const names = (table: unknown): string[] => ((table as WaveTable).rows ?? []).map((row) => String(row[0])).sort()

test.describe('File I/O inside a Remote Execution body over a name that is not UTF-8', () => {
  test.afterEach(async ({ request }) => {
    if (!createdTestId) return
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => {})
    const resp = await request.delete(`${BACKEND_URL}/tests/${createdTestId}`)
    expect([204, 404], `teardown must remove the imported Test, got ${resp.status()}`).toContain(resp.status())
    createdTestId = null
  })

  test('List shows the byte as \\xe9, and Read, Stats, Copy, Move and Delete by that path pass', async ({ page }) => {
    test.setTimeout(240_000)
    const runDir = `/tmp/wave-e2e-fio-nu-${randomUUID().slice(0, 8)}`
    const latinText = `latin-${runDir.slice(-8)}`
    const utf8Text = `utf8-${runDir.slice(-8)}`
    const fixture = loadFixture({ __DIR__: runDir, __LATIN__: latinText, __UTF8__: utf8Text })

    const open = (fixture.workflow.nodes as Json[]).find((node) => node.data.elementType === 'ssh-session-open')!
    expect(open.data.config.values.host, 'the import helper rewrites the sentinel').toBe(SSH_FIXTURE_HOST_SENTINEL)
    expect(String(open.data.config.values.port)).toBe(SSH_MAIN_PORT)

    const testId = await importValidateAndNavigate(page, fixture, { injectSsh: true })
    createdTestId = testId
    const validation = await validateTest(page.request, testId, 'run')
    expect(validation.errors, `the fixture must validate clean: ${JSON.stringify(validation.errors)}`).toHaveLength(0)

    const status = await startRun(page)
    const logs = await finishRun(page, status, BOOKEND, 180_000)
    const all = logs.join('\n')
    const nodeIdOf = (description: string): string =>
      (fixture.workflow.nodes as Json[]).find((node) => node.data.description === description)!.id as string

    await test.step('the session command ran before the body', async () => {
      await expectNodeStatus(page, nodeIdOf('Make the names on the host'), 'success')
    })

    const sessionId = await getActiveSessionId(page)
    const answer = await page.request.get(`${BACKEND_URL}/workbench/${sessionId}/variables`)
    const body = (await answer.json().catch(() => null)) as { data?: { variables?: Json } } | null
    expect(answer.status(), `the run's variables read back: ${JSON.stringify(body)}\n${all}`).toBe(200)
    const vars = body!.data!.variables as Record<string, { value: unknown }>

    await test.step('the session command made both names on the host', () => {
      expect(vars.make_exit.value, `make stderr: ${String(vars.make_stderr.value)}`).toBe(0)
    })

    await test.step('List keeps going and shows the byte as \\xe9 beside the UTF-8 name', () => {
      const table = vars.listing.value as WaveTable
      const rows = table.rows.map((row) => `${String(row[0])}|${String(row[1])}|${String(row[2])}|${String(row[4])}`).sort()
      expect(rows, all).toEqual(
        [
          `${LATIN}|${LATIN}|file|${Buffer.byteLength(latinText)}`,
          `${UTF8}|${UTF8}|file|${Buffer.byteLength(utf8Text)}`,
        ].sort(),
      )
      expect(vars.listing_count.value).toBe(2)
      expect(logs, all).toContain(`Listed 2 entries in ${runDir}`)
    })

    await test.step('Read and Stats by the listed path reach that file', () => {
      expect(vars.read_latin.value, all).toBe(latinText)
      expect(logs, all).toContain(`Read ${latinText.length} characters from ${runDir}/${LATIN}`)
      const stats = vars.latin_stats.value as Record<string, unknown>
      expect(stats.exists).toBe(true)
      expect(stats.type).toBe('file')
      expect(stats.size).toBe(Buffer.byteLength(latinText))
    })

    await test.step('Copy, Move and Delete by the \\x path act on the file', () => {
      expect(vars.read_copy.value, 'the copy holds the file text').toBe(latinText)
      expect(names(vars.listing_after.value), all).toEqual([LATIN, MOVED, UTF8].sort())
      expect(logs, all).toContain(`Deleted ${runDir}/${LATIN}`)
      expect(names(vars.listing_end.value), 'only the UTF-8 name is left').toEqual([UTF8])
    })

    await test.step('a Log of the listed names passes and shows the \\x form', () => {
      expect(
        logs.filter((line) => line === `names ${LATIN}|${UTF8}` || line === `names ${UTF8}|${LATIN}`),
        all,
      ).toHaveLength(1)
    })

    await test.step('every Block passed and the Finally path removed the host folder', async () => {
      await expectNodesSuccess(
        page,
        (fixture.workflow.nodes as Json[]).filter((node) => node.data.nodeType === 'plugin').map((node) => node.id as string),
      )
      expect(String(vars.gone_probe.value).trim(), all).toBe('gone')
      expect(vars.nu_caught.value, 'the Try path raised nothing').toBe(false)
    })
  })
})
