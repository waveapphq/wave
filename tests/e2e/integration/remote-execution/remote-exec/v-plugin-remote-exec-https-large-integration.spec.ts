/** Large HTTPS responses arrive whole inside a Remote Execution body (body and file mode, TLS 1.3 and 1.2), and a 4 MB echo read by two remote HTTP Blocks and one on the WAVE host keeps the backend answering (REQ-3.4.1.4, REQ-3.4.1.3). */

import fs from 'fs'
import path from 'path'
import { setTimeout as pause } from 'node:timers/promises'
import { test, expect } from '../../../helpers/playwright-fixtures'
import {
  getActiveSessionId,
  getSessionVariables,
  importValidateAndNavigate,
  sessionValue,
  type SessionVariables,
} from '../../../helpers/fixture-import'
import { getNodeStatuses, startRun } from '../../../helpers/k8s-run'
import { recordRuns, runTexts, waitForRunText } from '../../../helpers/log-reader'
import { BACKEND_URL, HTTP_TARGET_SERVICE } from '../../../helpers/config'

const BOOKEND = 'https-large-done'
/** One TLS record carries at most 16384 bytes; the echoed body spans several. */
const TLS_RECORD_BYTES = 16384
const PAYLOAD = `WAVE-LARGE-${'abcdefghij'.repeat(4000)}`

/** Each HTTP Block in the body: its node id, response mode and pinned TLS version. */
const LEGS = {
  b13: { id: '42e24893-e3fa-5eb6-9c4f-c16e672bcc29', mode: 'body', version: '1.3' },
  b12: { id: 'd6049b7b-e603-546c-91d8-b46a64df9bc6', mode: 'body', version: '1.2' },
  f13: { id: '155ccde1-18f0-52bf-b2e0-f83cd94745dd', mode: 'file', version: '1.3' },
  f12: { id: '3d95eeb0-eae6-5e5b-a922-9f02cb0165a6', mode: 'file', version: '1.2' },
} as const
type Leg = keyof typeof LEGS

type Node = { id: string; data: { config: { values: Record<string, unknown> } } }

const out = (vars: SessionVariables, leg: Leg, name: string): unknown => sessionValue(vars, `r_${leg}_${name}`)

const MB_BOOKEND = 'https-4mb-done'
const MB_BODY = 'w'.repeat(4_000_000)
/** A health call WAVE answers in milliseconds; seconds mean its main thread is stuck. */
const HEALTH_BOUND_MS = 5_000

/** The 4 MB legs: two in the Remote Execution body, one on the WAVE host, each with its pinned suite. */
const MB_LEGS = {
  rg13: {
    id: 'ce7916b4-28a8-4f9b-b37e-4d0c8f084b28',
    host: `${HTTP_TARGET_SERVICE}:9443`,
    version: '1.3',
    pin: 'TLS_AES_128_GCM_SHA256',
    cipher: 'TLS_AES_128_GCM_SHA256',
  },
  rc12: {
    id: '0b1c41c0-434b-48da-b925-0ade0a26f3c8',
    host: `${HTTP_TARGET_SERVICE}:9443`,
    version: '1.2',
    pin: 'ECDHE-RSA-AES128-SHA256',
    cipher: 'TLS_ECDHE_RSA_WITH_AES_128_CBC_SHA256',
  },
  lg13: {
    id: '6120e0d3-de7f-4584-a6ef-a4163306d49c',
    host: '127.0.0.1:9449',
    version: '1.3',
    pin: 'TLS_AES_128_GCM_SHA256',
    cipher: 'TLS_AES_128_GCM_SHA256',
  },
} as const
type MbLeg = keyof typeof MB_LEGS

function loadFixture(): Record<string, any> {
  const text = fs.readFileSync(path.resolve(__dirname, 'fixture-https-large.json'), 'utf-8')
  return JSON.parse(text.split('__PAYLOAD__').join(PAYLOAD)) as Record<string, any>
}

test.describe('Large HTTPS response inside Remote Execution', () => {
  test('HTTP Blocks on the SSH host read an echoed body over 16 KB whole in body and file mode on TLS 1.3 and 1.2', async ({
    page,
  }) => {
    test.setTimeout(240_000)
    const fixture = loadFixture()

    await test.step('each HTTP Block posts the large body to the internal target on its pinned TLS version', () => {
      expect(Buffer.byteLength(PAYLOAD)).toBeGreaterThan(2 * TLS_RECORD_BYTES)
      const nodes = fixture.workflow.nodes as Node[]
      for (const leg of Object.values(LEGS)) {
        const values = (nodes.find((node) => node.id === leg.id) as Node).data.config.values
        expect(values.url).toBe(`https://${HTTP_TARGET_SERVICE}:9443/echo`)
        expect(values.method).toBe('POST')
        expect(values.body).toBe(PAYLOAD)
        expect(values.response_mode).toBe(leg.mode)
        expect(values.tls_min_version).toBe(leg.version)
        expect(values.tls_max_version).toBe(leg.version)
      }
    })

    await importValidateAndNavigate(page, fixture, { injectSsh: true })
    await recordRuns(page)

    const status = await startRun(page)
    await expect(status).not.toHaveAttribute('data-status', 'running', { timeout: 180_000 })
    const verdict = await status.getAttribute('data-status')
    const ended = (await runTexts(page)).join('\n')
    const blocks = JSON.stringify(await getNodeStatuses(page), null, 2)
    expect(verdict, `the run passes with every large response read whole.\n${blocks}\n${ended}`).toBe('passed')
    const logs = await waitForRunText(page, BOOKEND, 30_000)
    const vars = await getSessionVariables(page, await getActiveSessionId(page))
    const hostDir = String(sessionValue(vars, 'host_dir')).trim()

    await test.step('every HTTP Block reads status 200 on its pinned TLS version', () => {
      for (const [leg, { version }] of Object.entries(LEGS) as [Leg, (typeof LEGS)[Leg]][]) {
        expect(out(vars, leg, 'status_code'), `${leg} status`).toBe(200)
        const trace = out(vars, leg, 'trace') as { tls?: { protocol?: string } }
        expect(trace?.tls?.protocol, `${leg} protocol`).toBe(`TLSv${version}`)
      }
      expect(logs).toContain(`https-large b13=200 b12=200 f13=200 f12=200 ${BOOKEND}`)
    })

    await test.step('body mode binds the whole echoed body with the large payload in it', () => {
      for (const leg of ['b13', 'b12'] as const) {
        const body = String(out(vars, leg, 'body'))
        expect(Buffer.byteLength(body), `${leg} body bytes`).toBeGreaterThan(Buffer.byteLength(PAYLOAD))
        expect((JSON.parse(body) as { body?: string }).body, `${leg} echoed payload`).toBe(PAYLOAD)
        expect(out(vars, leg, 'size'), `${leg} size`).toBe(Buffer.byteLength(body))
        expect(out(vars, leg, 'sha256'), `${leg} sha256`).toBe('')
      }
    })

    await test.step('file mode writes the whole file on the host, with the sha256 sha256sum reads there', () => {
      const sums = String(sessionValue(vars, 'host_sums'))
      for (const leg of ['f13', 'f12'] as const) {
        const file = `${hostDir}/large-${leg}.json`
        expect(out(vars, leg, 'body'), `${leg} path`).toBe(file)
        expect(Number(out(vars, leg, 'size')), `${leg} size`).toBeGreaterThan(Buffer.byteLength(PAYLOAD))
        const digest = String(out(vars, leg, 'sha256'))
        expect(digest, `${leg} sha256`).toMatch(/^[0-9a-f]{64}$/)
        expect(sums, `${leg} on the host`).toContain(`${digest}  ${file}`)
      }
      expect(String(sessionValue(vars, 'cleaned')).trim()).toBe('cleaned')
    })
  })

  test('Two HTTP Blocks on the SSH host read a 4 MB answer whole on TLS 1.3 GCM and TLS 1.2 CBC while WAVE keeps answering', async ({
    page,
  }) => {
    test.setTimeout(300_000)
    const text = fs.readFileSync(path.resolve(__dirname, 'fixture-https-4mb.json'), 'utf-8')
    const fixture = JSON.parse(text) as Record<string, any>

    await test.step('each HTTP Block posts a 4 MB body to /echo in body mode on its pinned TLS version and suite', () => {
      const nodes = fixture.workflow.nodes as Node[]
      for (const leg of Object.values(MB_LEGS)) {
        const values = (nodes.find((node) => node.id === leg.id) as Node).data.config.values
        expect(values.url).toBe(`https://${leg.host}/echo`)
        expect(values.method).toBe('POST')
        expect(values.body).toBe("'w' * 4000000")
        expect(values.response_mode).toBe('body')
        expect(values.max_size).toBeGreaterThan(2 * MB_BODY.length)
        expect(values.tls_min_version).toBe(leg.version)
        expect(values.tls_max_version).toBe(leg.version)
        expect(values.cipher_suites).toEqual([leg.pin])
      }
    })

    await importValidateAndNavigate(page, fixture, { injectSsh: true, injectHttp: true })
    await recordRuns(page)

    const status = await startRun(page)
    await test.step('WAVE answers a health call within 5 s all through the run', async () => {
      const deadline = Date.now() + 240_000
      do {
        const signal = AbortSignal.timeout(HEALTH_BOUND_MS)
        const response = await fetch(`${BACKEND_URL}/health`, { signal })
        await response.arrayBuffer()
        expect(response.ok, `GET /health answered ${response.status}`).toBe(true)
        await pause(250)
      } while ((await status.getAttribute('data-status')) === 'running' && Date.now() < deadline)
    })

    await expect(status).not.toHaveAttribute('data-status', 'running', { timeout: 10_000 })
    const verdict = await status.getAttribute('data-status')
    const ended = (await runTexts(page)).join('\n').slice(0, 20_000)
    const blocks = JSON.stringify(await getNodeStatuses(page), null, 2)
    expect(verdict, `the run passes with every 4 MB answer read whole.\n${blocks}\n${ended}`).toBe('passed')
    const logs = await waitForRunText(page, MB_BOOKEND, 30_000)
    const vars = await getSessionVariables(page, await getActiveSessionId(page))
    const mbOut = (leg: MbLeg, name: string): unknown => sessionValue(vars, `r_${leg}_${name}`)

    await test.step('every HTTP Block reads status 200 on its pinned TLS version and suite', () => {
      for (const [leg, { version, cipher }] of Object.entries(MB_LEGS) as [MbLeg, (typeof MB_LEGS)[MbLeg]][]) {
        expect(mbOut(leg, 'status_code'), `${leg} status`).toBe(200)
        const trace = mbOut(leg, 'trace') as { tls?: { protocol?: string; cipher?: string } }
        expect(trace?.tls?.protocol, `${leg} protocol`).toBe(`TLSv${version}`)
        expect(trace?.tls?.cipher, `${leg} cipher`).toBe(cipher)
      }
      expect(logs).toContain(`https-4mb rg13=200 rc12=200 lg13=200 ${MB_BOOKEND}`)
    })

    await test.step('each answer binds the whole echoed 4 MB body', () => {
      for (const leg of Object.keys(MB_LEGS) as MbLeg[]) {
        const body = String(mbOut(leg, 'body'))
        expect(mbOut(leg, 'size'), `${leg} size`).toBe(Buffer.byteLength(body))
        const echoed = (JSON.parse(body) as { body?: string }).body ?? ''
        expect(echoed.length, `${leg} echoed length`).toBe(MB_BODY.length)
        expect(echoed === MB_BODY, `${leg} echoed body is the 4 MB sent`).toBe(true)
      }
    })
  })
})
