/** V-K8S-COPY-NON-UTF8: K8s Copy from a pod shows a name that is not UTF-8 as \xNN and lands its bytes (REQ-3.4.1.5, REQ-4.6.9). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { getActiveSessionId, importValidateAndNavigate } from '../../../helpers/fixture-import'
import { expectNodeStatus, finishRun, startRun } from '../../../helpers/k8s-run'
import { seedRun, type SeededRun } from '../../../helpers/k8s-seed'
import { BACKEND_URL, K8S_ADMIN_TOKEN, K8S_CA_PEM } from '../../../helpers/config'
import { deleteTest } from '../../block-settings/file-picker/picker'
import {
  artifactRef,
  buildExecFixture,
  CONTAINER_APP,
  copiedLine,
  copyRows,
  EXEC_POD,
  expectLegStatuses,
  expectLine,
  expectMarkers,
  expectStreams,
  expectSuccess,
  nodeId,
  podFile,
  shellCommand,
  type ExecContext,
  type ExecLeg,
  type SessionVariables,
} from './cases-exec'

const MARKER = 'k8s-copy-non-utf8-done'

/** The name with byte E9 as WAVE writes it, and the same word in UTF-8; its first letter is escaped for the spelling check. */
const LATIN_NAME = '\x63af\\xe9.txt'
const UTF8_NAME = 'café.txt'

/** The ASCII the pod's shell turns into each name's bytes. */
const LATIN_BYTES = "$(printf '\\143af\\351.txt')"
const UTF8_BYTES = "$(printf '\\143af\\303\\251.txt')"

let run: SeededRun
let ctx: ExecContext
const createdTests: string[] = []

const latinText = (): string => `latin-${ctx.suffix}`
const utf8Text = (): string => `utf8-${ctx.suffix}`
const podFolder = (): string => podFile(ctx, 'nu-dir')
const folderArtifact = (): string => `${ctx.suffix}-nu-dir`
const oneArtifact = (): string => String.raw`${ctx.suffix}-nu-one\xe9.txt`

function nonUtf8Legs(): ExecLeg[] {
  const folder = podFolder()
  const make = [
    `mkdir -p ${folder}`,
    `printf %s '${latinText()}' > ${folder}/${LATIN_BYTES}`,
    `printf %s '${utf8Text()}' > ${folder}/${UTF8_BYTES}`,
  ].join(' && ')
  return [
    {
      key: 'make',
      ids: ['KE-21'],
      what: 'write a name that is not UTF-8 beside a UTF-8 one',
      block: 'exec',
      values: { pod: EXEC_POD, container: CONTAINER_APP, command: shellCommand(make) },
    },
    {
      key: 'pulldir',
      ids: ['KE-21'],
      what: 'pull the folder holding both names',
      block: 'copy',
      values: {
        direction: 'from_pod',
        pod: EXEC_POD,
        container: CONTAINER_APP,
        source_path: folder,
        target_path: `artifact://${folderArtifact()}`,
      },
    },
    {
      key: 'readlatin',
      ids: ['KE-22'],
      what: 'read the landed file by its \\x path',
      block: 'file',
      values: { operation: 'read', path: `artifact://${folderArtifact()}/${LATIN_NAME}` },
    },
    {
      key: 'readutf8',
      ids: ['KE-22'],
      what: 'read the landed UTF-8 file',
      block: 'file',
      values: { operation: 'read', path: `artifact://${folderArtifact()}/${UTF8_NAME}` },
    },
    {
      key: 'pullone',
      ids: ['KE-23'],
      what: 'pull one file by its \\x Source and Target',
      block: 'copy',
      values: {
        direction: 'from_pod',
        pod: EXEC_POD,
        container: CONTAINER_APP,
        source_path: `${folder}/${LATIN_NAME}`,
        target_path: artifactRef(ctx, String.raw`nu-one\xe9.txt`),
      },
    },
    {
      key: 'readone',
      ids: ['KE-23'],
      what: 'read the single pull by its \\x path',
      block: 'file',
      values: { operation: 'read', path: `artifact://${oneArtifact()}` },
    },
  ]
}

const contentVar = (key: string): string => `${key}_content`

/** Bind each File I/O Read leg's content, which the shared builder leaves unbound. */
function bindReadContent(fixture: Record<string, any>, legs: readonly ExecLeg[]): void {
  for (const leg of legs.filter((entry) => entry.block === 'file')) {
    const node = (fixture.workflow.nodes as Array<Record<string, any>>).find((entry) => entry.id === `file-${leg.key}`)
    expect(node, `the built fixture holds the File I/O leg ${leg.key}`).toBeTruthy()
    node!.data.config.outputBindings = { content: contentVar(leg.key) }
    fixture.variables[contentVar(leg.key)] = { value: '', type: 'string', scope: 'test' }
  }
}

/** Import and run the fixture; returns once the run has ended, its console not yet read. */
async function runFixture(page: Page, fixture: Record<string, unknown>): Promise<Locator> {
  const testId = await importValidateAndNavigate(page, fixture, { injectHttp: true })
  createdTests.push(testId)
  const status = await startRun(page)
  await expect(status).not.toHaveAttribute('data-status', 'running', { timeout: 240_000 })
  return status
}

test.describe('K8s Copy of a name that is not UTF-8 (real kwok cluster)', () => {
  test.beforeAll(async ({ request }) => {
    test.setTimeout(180_000)
    run = await seedRun(request, 'exec')
    ctx = { namespace: run.namespace, suffix: run.suffix }
  })

  test.afterAll(async ({ request }) => {
    while (createdTests.length > 0) await deleteTest(request, createdTests.pop() as string)
    await run?.teardown()
  })

  test('a pulled folder shows the byte as \\xe9, lands its bytes, and the \\x path reads and pulls it (KE-21 to KE-23)', async ({
    page,
  }) => {
    test.setTimeout(300_000)
    const legs = nonUtf8Legs()
    const fixture = buildExecFixture(legs, {
      adminToken: K8S_ADMIN_TOKEN,
      caCert: K8S_CA_PEM,
      namespace: run.namespace,
      name: 'K8s Copy Non UTF-8 E2E Test',
      bookend: MARKER,
    }) as Record<string, any>
    bindReadContent(fixture, legs)
    const status = await runFixture(page, fixture)
    const folder = podFolder()

    await test.step('the pod command and the folder pull ran', async () => {
      await expectNodeStatus(page, nodeId(legs[0]), 'success')
      await expectNodeStatus(page, nodeId(legs[1]), 'success')
    })

    const answer = await page.request.get(`${BACKEND_URL}/workbench/${await getActiveSessionId(page)}/variables`)
    const body = (await answer.json().catch(() => null)) as { data?: { variables?: SessionVariables } } | null
    expect(answer.status(), `the run's variables read back: ${JSON.stringify(body)}`).toBe(200)
    const vars = body!.data!.variables!

    await test.step('the pod command made both names', () => {
      expectStreams(vars, 'make', { stdout: '', stderr: '', exitCode: 0 })
    })

    const rows = copyRows(vars, 'pulldir')
    await test.step('KE-21: the folder pull shows the byte as \\xe9 beside the UTF-8 name', () => {
      expect(rows.map((row) => row.source).sort(), 'one row per file').toEqual(
        [`${folder}/${LATIN_NAME}`, `${folder}/${UTF8_NAME}`].sort(),
      )
    })

    const logs = await finishRun(page, status, MARKER, 240_000)
    const all = logs.join('\n')

    await test.step('KE-21: each pulled file landed under its name, with its size, and the folder pull printed its console line', () => {
      for (const [name, text] of [
        [LATIN_NAME, latinText()],
        [UTF8_NAME, utf8Text()],
      ] as const) {
        const row = rows.find((entry) => entry.source === `${folder}/${name}`)!
        expect(row.target.endsWith(`/${folderArtifact()}/${name}`), `${name} TARGET: ${row.target}`).toBe(true)
        expect(row.size, `${name} SIZE`).toBe(Buffer.byteLength(text))
      }
      const landedFolder = rows[0].target.slice(0, rows[0].target.lastIndexOf('/'))
      expectLine(logs, copiedLine(folder, landedFolder))
      expectSuccess(vars, 'pulldir')
    })

    await test.step('KE-22: File I/O reads the landed file by the \\x path', () => {
      expect(vars[contentVar('readlatin')]?.value, `the file landed under its own bytes.\n${all}`).toBe(latinText())
      expect(vars[contentVar('readutf8')]?.value).toBe(utf8Text())
    })

    await test.step('KE-23: a \\x Source and Target pull that one file and land it under the byte', () => {
      const rows = copyRows(vars, 'pullone')
      expect(rows.length, `one file is one row.\n${all}`).toBe(1)
      expect(rows[0].source).toBe(`${folder}/${LATIN_NAME}`)
      expect(rows[0].target.endsWith(`/${oneArtifact()}`), `TARGET: ${rows[0].target}`).toBe(true)
      expect(rows[0].size).toBe(Buffer.byteLength(latinText()))
      expectSuccess(vars, 'pullone')
      expect(vars[contentVar('readone')]?.value, all).toBe(latinText())
    })

    await test.step('every leg reported its ids, went green, and the run passed', async () => {
      expectMarkers(logs, legs)
      await expectLegStatuses(page, legs)
      await expect(page.locator('[data-testid="workflow-status"]')).toHaveAttribute('data-status', 'passed')
    })
  })
})
