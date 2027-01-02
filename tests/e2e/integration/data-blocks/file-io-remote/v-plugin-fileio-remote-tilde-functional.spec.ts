/** V-PLUGIN-FILEIO-REMOTE-TILDE-FUNCTIONAL: inside a Remote Execution body a File I/O path that is ~ or starts with ~/ means the SSH user's home (REQ-3.4.3.12). */

import fs from 'fs'
import path from 'path'
import { randomUUID } from 'node:crypto'
import { test, expect } from '../../../helpers/playwright-fixtures'
import { getActiveSessionId, getSessionVariables, importValidateAndNavigate } from '../../../helpers/fixture-import'
import { validateTest } from '../../../helpers/fn-seed'
import { expectNodesSuccess, finishRunAnyVerdict, startRun } from '../../../helpers/k8s-run'
import {
  BACKEND_URL,
  SSH_FIXTURE_HOST_SENTINEL,
  SSH_MAIN_PORT,
  SSH_STACK_PASSWORD,
  SSH_STACK_USER,
} from '../../../helpers/config'

type Json = Record<string, any>
type WaveTable = { columns: Array<{ name: string; type: string }>; rows: unknown[][] }

const FIXTURE_FILE = 'tilde.fixture.json'
const BOOKEND = 'fileio-remote-tilde-done'

let createdTestId: string | null = null

function loadFixture(): Json {
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, FIXTURE_FILE), 'utf-8')) as Json
}

function nodeByDescription(fixture: Json, description: string): Json {
  const found = (fixture.workflow.nodes as Json[]).find((node) => node.data.description === description)
  expect(found, `the fixture must hold the Block "${description}"`).toBeTruthy()
  return found as Json
}

test.describe('File I/O inside a Remote Execution body with a path that starts with ~', () => {
  test.afterEach(async ({ request }) => {
    if (!createdTestId) return
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => {})
    const resp = await request.delete(`${BACKEND_URL}/tests/${createdTestId}`)
    expect([204, 404], `teardown must remove the imported Test, got ${resp.status()}`).toContain(resp.status())
    createdTestId = null
  })

  test('Write to ~/<name> lands in the SSH user home, where Read of <name>, List of ~, Copy and Delete by ~/ find it', async ({
    page,
  }) => {
    test.setTimeout(240_000)

    const fixture = loadFixture()
    const fileName = `wave-e2e-tilde-${randomUUID().slice(0, 8)}.txt`
    const copyName = `${fileName}.copy`
    fixture.variables.file_name.value = fileName
    const payload = String(fixture.variables.payload.value)

    await test.step('the fixture targets the stack SSH host and uses ~ paths in the body', () => {
      const open = (fixture.workflow.nodes as Json[]).find((node) => node.data.elementType === 'ssh-session-open')!
      const values = open.data.config.values
      expect(values.host, 'the import helper rewrites the sentinel').toBe(SSH_FIXTURE_HOST_SENTINEL)
      expect(String(values.port)).toBe(SSH_MAIN_PORT)
      expect(values.username).toBe(SSH_STACK_USER)
      expect(values.password).toBe(SSH_STACK_PASSWORD)
      expect(nodeByDescription(fixture, 'Write to a tilde path').data.config.values.path).toBe("'~/' + file_name")
      expect(nodeByDescription(fixture, 'Read the plain name').data.config.values.path).toBe('file_name')
      expect(nodeByDescription(fixture, 'List the bare tilde').data.config.values.path).toBe("'~'")
    })

    const testId = await importValidateAndNavigate(page, fixture, { injectSsh: true })
    createdTestId = testId
    const validation = await validateTest(page.request, testId, 'run')
    expect(validation.status, `validate answered ${validation.status}`).toBe(200)
    expect(validation.errors, `the fixture must validate clean: ${JSON.stringify(validation.errors)}`).toHaveLength(0)

    const status = await startRun(page)
    const { verdict, logs } = await finishRunAnyVerdict(page, status, BOOKEND, 180_000)
    const all = logs.join('\n')
    const vars = await getSessionVariables(page, await getActiveSessionId(page))

    const home = String(vars.ssh_home.value).trim()
    expect(home, `the SSH session reads the user's home folder.\n${all}`).toMatch(/^\/\S+$/)

    await test.step('Write to ~/<name> writes the file in the SSH user home', () => {
      expect(logs, all).toContain(`Wrote ${payload.length} characters to ${home}/${fileName}`)
    })

    await test.step('Read of the plain name reads the file Write put under ~/', () => {
      expect(vars.read_plain.value, all).toBe(payload)
      expect(logs, all).toContain(`Read ${payload.length} characters from ${home}/${fileName}`)
    })

    await test.step('Read of ~/<name> reads the same file', () => {
      expect(vars.read_tilde.value, all).toBe(payload)
    })

    await test.step('List of a bare ~ lists the SSH user home, the written file included', () => {
      expect(
        logs.some((line) => /^Listed \d+ entries in /.test(line) && line.endsWith(` entries in ${home}`)),
        all,
      ).toBeTruthy()
      const table = vars.home_listing.value as WaveTable
      const row = table.rows.find((entry) => String(entry[0]) === fileName)
      expect(row, `the home listing must hold ${fileName}.\n${all}`).toBeTruthy()
      expect((row as unknown[])[2]).toBe('file')
    })

    await test.step('Copy from ~/<name>, Read and Delete of ~/<name>.copy act in the SSH user home', () => {
      expect(logs, all).toContain(`Copied ${home}/${fileName} to ${home}/${copyName}`)
      expect(vars.read_copy.value, all).toBe(payload)
      expect(logs, all).toContain(`Deleted ${home}/${copyName}`)
    })

    await test.step('over SSH the file is in home, no folder named ~ holds it, and the copy is gone', () => {
      expect(String(vars.home_probe.value).trim().split('\n'), all).toEqual([
        `yes ${fileName}`,
        `no ~/${fileName}`,
        `no ${copyName}`,
      ])
    })

    await test.step('the run passed and the Finally path removed the files', async () => {
      expect(verdict, all).toBe('passed')
      await expectNodesSuccess(
        page,
        (fixture.workflow.nodes as Json[])
          .filter((node) => node.data.nodeType === 'plugin')
          .map((node) => node.id as string),
      )
      expect(vars.tilde_caught.value, 'the Try path raised nothing').toBe(false)
      expect(String(vars.gone_probe.value).trim(), all).toBe('gone')
    })
  })
})
