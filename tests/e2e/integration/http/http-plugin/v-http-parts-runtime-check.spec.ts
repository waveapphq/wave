/** A Test saved with a bad multipart part fails at the HTTP Block before sending (REQ-5.2.7.3). */

import { randomUUID } from 'node:crypto'
import fs from 'fs'
import path from 'path'
import { test, expect } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import {
  expectNothingSent,
  getActiveSessionId,
  getSessionVariables,
  injectHttpHost,
  sessionValue,
} from '../../../helpers/fixture-import'
import {
  dismissLoadDialogIfPresent,
  openTest,
  rawPersistTest,
  releaseWorkbenchOwnership,
} from '../../../helpers/fn-seed'
import { expectNodeStatus, finishRun, startRun } from '../../../helpers/k8s-run'
import { readTestDataContent, uploadTestData } from '../../../helpers/testdata'

const RUN_KEY = `${Date.now()}-${randomUUID().slice(0, 6)}`
const BOOKEND = `parts-runtime-check-done-${RUN_KEY}`
const PAYLOAD_FILE = 'parts-payload.txt'
const PAYLOAD = `parts-payload-${RUN_KEY}\n`

const TEXT_MESSAGE = (n: number) => `Part #${n}: text parts need "name" and "value"`
const FILE_MESSAGE = (n: number) => `Part #${n}: file parts need "name" and "source"`

interface Leg {
  /** Prefix of the leg's variables: <leg>_error, <leg>_caught, <leg>_probe_status, <leg>_probe_body. */
  leg: string
  http: string
  catchLog: string
  probe: string
  catchMarker: string
  parts: Array<Record<string, string>>
  message: string
}

const LEGS: Leg[] = [
  {
    leg: 'text',
    http: 'f9779a0b-9355-454a-a61b-711faaae3240',
    catchLog: '1e2aaf4d-6357-499a-a6a3-5fecb2828539',
    probe: '76e9cbc3-eaf8-4a65-aa34-d12a98e288f7',
    catchMarker: 'text-part-caught',
    parts: [{ kind: 'text', name: '', value: 'report' }],
    message: TEXT_MESSAGE(0),
  },
  {
    leg: 'file_name',
    http: '77606f76-a3c6-4827-897e-d5aca936d3d5',
    catchLog: '628f7175-5c77-43b2-85f1-d5bfdd9aa2a8',
    probe: '5ece713a-f828-4ea3-89ab-e8f43bc52fd0',
    catchMarker: 'file-name-part-caught',
    parts: [
      { kind: 'text', name: 'meta', value: 'report' },
      { kind: 'file', name: '', source: `testdata://${PAYLOAD_FILE}` },
    ],
    message: FILE_MESSAGE(1),
  },
  {
    leg: 'file_source',
    http: '1943ef5c-503b-4604-8ab9-e938cb957092',
    catchLog: 'c7c2b3b6-135c-4c8d-99bc-ee5f32ace0a1',
    probe: '09933634-5c90-400d-baaa-ec30a6d2f2fd',
    catchMarker: 'file-source-part-caught',
    parts: [{ kind: 'file', name: 'report', source: '' }],
    message: FILE_MESSAGE(0),
  },
]
const BOOKEND_NODE = '1eb1a3d7-e2b2-44a9-b0a4-539b524a84c2'

interface FixtureShape {
  name: string
  workflow: { nodes: Array<Record<string, any>>; edges: Array<Record<string, unknown>> }
  variables: Record<string, { value: unknown; type: string; scope: string }>
}

function loadFixture(): FixtureShape {
  const raw = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, 'fixture-parts-runtime-check.json'), 'utf-8'),
  ) as FixtureShape
  raw.name = `${raw.name} ${RUN_KEY}`
  raw.variables.run_key.value = RUN_KEY
  return injectHttpHost(raw as unknown as Record<string, unknown>) as unknown as FixtureShape
}

let testId = ''

test.describe('V-HTTP-PARTS-RUNTIME-CHECK: a bad multipart part fails at run time', () => {
  test.beforeAll(async ({ request }) => {
    await ensureEnvironment(request)
    const fixture = loadFixture()
    // Stored as a Test saved before the part check: the admin bulk route skips the save check.
    testId = await rawPersistTest(request, {
      name: fixture.name,
      nodes: fixture.workflow.nodes,
      edges: fixture.workflow.edges,
      variables: fixture.variables,
    })
    await uploadTestData(request, testId, '', PAYLOAD_FILE, PAYLOAD, { mimeType: 'text/plain' })
  })

  test.afterAll(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
    await releaseWorkbenchOwnership(request)
    if (testId) await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
  })

  test('a Test saved with a bad part fails at the HTTP Block with the part message', async ({
    page,
    request,
  }) => {
    await test.step('the stored Test holds each bad part as seeded', async () => {
      expect(await readTestDataContent(request, testId, PAYLOAD_FILE)).toBe(PAYLOAD)
      const stored = await request.get(`${BACKEND_URL}/tests/${testId}`)
      expect(stored.ok(), `GET /tests/${testId} failed: ${stored.status()}`).toBeTruthy()
      const nodes = ((await stored.json()).data.workflow.nodes ?? []) as Array<Record<string, any>>
      for (const leg of LEGS) {
        const values = nodes.find((n) => n.id === leg.http)?.data?.config?.values ?? {}
        expect(values.body_mode, `${leg.leg} sends a multipart body`).toBe('multipart')
        expect(values.parts, `${leg.leg} keeps its parts`).toEqual(leg.parts)
      }
    })

    await test.step('saving the same workflow now is refused with one finding per bad part', async () => {
      const fixture = loadFixture()
      const refused = await request.post(`${BACKEND_URL}/tests`, {
        data: { ...fixture, name: `${fixture.name} resave` },
      })
      const body = await refused.json().catch(() => null)
      if (refused.ok() && body?.data?.id) {
        await request.delete(`${BACKEND_URL}/tests/${body.data.id}`).catch(() => undefined)
      }
      expect(refused.status(), `a bad part is refused at save: ${JSON.stringify(body)}`).toBe(422)
      expect(
        (body.error.details as Array<{ code: string; node_id: string; message: string }>).map((d) => [
          d.code,
          d.node_id,
          d.message,
        ]),
      ).toEqual(LEGS.map((leg) => ['INVALID_MULTIPART_PART', leg.http, leg.message]))
    })

    await openTest(page, testId)
    await dismissLoadDialogIfPresent(page)
    const status = await startRun(page)
    const logs = await finishRun(page, status, BOOKEND)

    const variables = await getSessionVariables(page, await getActiveSessionId(page))
    for (const leg of LEGS) {
      await test.step(`${leg.leg}: the HTTP Block failed with the part message and sent nothing`, async () => {
        await expectNodeStatus(page, leg.http, 'failed')
        expect(sessionValue(variables, `${leg.leg}_caught`), 'the Try/Catch caught the failure').toBe(true)
        const error = sessionValue(variables, `${leg.leg}_error`) as Record<string, unknown>
        expect(error.message, 'the error is the part message').toBe(leg.message)
        expect(error.element_type).toBe('http-client')
        expect(logs, 'the catch path ran').toContain(leg.catchMarker)
        expectNothingSent(variables, {
          status: `${leg.leg}_probe_status`,
          body: `${leg.leg}_probe_body`,
        })
      })
    }

    await test.step('the run passed through every probe to its bookend', async () => {
      for (const leg of LEGS) {
        await expectNodeStatus(page, leg.catchLog, 'success')
        await expectNodeStatus(page, leg.probe, 'success')
      }
      await expectNodeStatus(page, BOOKEND_NODE, 'success')
    })
  })
})
