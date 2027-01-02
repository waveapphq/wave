/** HTTP inside a Remote Execution body honors every setting as on WAVE (REQ-3.4.1.4, HTTP-11, HTTP-12). */

import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'node:crypto'
import { test, expect } from '../../../helpers/playwright-fixtures'
import {
  getActiveSessionId,
  getSessionVariables,
  sessionValue,
  type SessionVariables,
} from '../../../helpers/fixture-import'
import { finishRun, startRun } from '../../../helpers/k8s-run'
import { deleteTest, importWithTestData } from '../../block-settings/file-picker/picker'
import { newToken, withToken } from '../../../functional/script-blocks/shell-blocks/shell-helpers'

const BOOKEND = 'http-parity-done'
const TESTDATA_PAYLOAD = '{"kind":"parity","from":"testdata"}'
const HOST_PAYLOAD = '{"kind":"parity","from":"file"}'
const PART_CONTENT = 'WAVE-REMOTE-MULTIPART-PART'
const ARTIFACT_REFUSAL =
  'artifact:// paths are not available on the remote host - use an absolute or relative path on the remote host'
const CAP_WARN = /^Response size exceeded .+ - truncated$/

/** Every HTTP Block pair: the same Block on WAVE (`w`) and inside the body (`r`). */
const PAIRS = {
  cap: { w: 'ee493725-1601-5067-8da8-417b94d9b973', r: 'e725cf7c-1e2b-5bf1-8fc2-ce7139d40b13' },
  retry: { w: '2439e5df-3bb3-57ef-9323-40354e1642a9', r: '50558e9c-9beb-5c89-ba26-c0db94a70907' },
  redir: { w: '5ce31367-5642-59ca-9ad3-7cc0ce4dc2ce', r: '1c715ea5-1e0d-5640-ba76-d2b197ae9cb5' },
  redirover: { w: 'e09544e6-e80d-5059-8fb1-ea2f40b931ec', r: '28d5a754-fa7c-5448-a0fb-3b0136d86fdf' },
  form: { w: '3c47318a-64ff-52d3-9e0b-2eafa98a4864', r: '201e468d-c0eb-5c56-8aaa-d448758e31e2' },
  multi: { w: '1f6a2f62-9ce4-5f75-8aaa-002a30a26bcb', r: '9abef84f-2691-5a32-ae5b-d5b59a1b9ebd' },
  filetd: { w: '82eaf7c2-6718-56af-8629-1210802358b3', r: '4c82042b-fb00-5a1b-8f4e-81edc3f5a3b2' },
  filehost: { w: '8d24ebf4-dac7-5005-9232-9b454cc24eec', r: '0db5c9a0-a7c5-59ce-8067-27307c383fba' },
  dlauto: { w: 'df925293-a049-5308-957c-2c4259ed8a62', r: 'ed2c071c-da4f-5828-b502-49142b58645f' },
  dlpath: { w: 'f2bc94ae-8f70-5947-bc3b-1cad4380d2cc', r: '1ed1bf6e-cf16-5627-a36e-0639e332d464' },
} as const

/** The settings that may differ inside a pair: where the request goes and where a file sits. */
const PLACE_KEYS = new Set(['url', 'file_source', 'file_path'])

const sha256 = (text: string): string => crypto.createHash('sha256').update(text).digest('hex')

/** What the http-target catch-all answers for a path, byte for byte. */
const catchAll = (pathname: string): string => JSON.stringify({ message: 'HTTPS simulator', path: pathname })

type Node = { id: string; data: { label: string; expressionFields: string[]; config: { values: Record<string, unknown> } } }

function out(vars: SessionVariables, side: 'w' | 'r', leg: string, name: string): unknown {
  return sessionValue(vars, `${side}_${leg}_${name}`)
}

/** The /echo reply of one side: the body the server received and its Content-Type. */
function echoed(vars: SessionVariables, side: 'w' | 'r', leg: string): { body: string; type: string } {
  const reply = JSON.parse(String(out(vars, side, leg, 'body'))) as {
    body?: string
    headers: Record<string, string>
  }
  return { body: reply.body ?? '', type: reply.headers['content-type'] ?? '' }
}

function traceKeys(vars: SessionVariables, side: 'w' | 'r', leg: string): string[] {
  const trace = out(vars, side, leg, 'trace') as Record<string, unknown> | null
  expect(trace && typeof trace === 'object', `${side}_${leg}_trace is a map`).toBe(true)
  return Object.keys(trace as Record<string, unknown>).sort()
}

test.describe('HTTP Block on a remote host against a WAVE run of the same Block', () => {
  let waveDir = ''
  let testId: string | undefined

  test.beforeAll(() => {
    waveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave-e2e-http-parity-'))
    fs.writeFileSync(path.join(waveDir, 'payload.json'), HOST_PAYLOAD)
  })

  test.afterAll(async ({ request }) => {
    if (testId) await deleteTest(request, testId)
    fs.rmSync(waveDir, { recursive: true, force: true })
  })

  test('Max Size, retries, Max Redirects, every body mode, file download and the outputs match', async ({ page }) => {
    test.setTimeout(300_000)
    const token = newToken()
    const fixture = withToken(
      JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture-http-parity.json'), 'utf-8')),
      token,
    ) as Record<string, any>
    fixture.variables.token.value = token
    fixture.variables.wave_dir.value = waveDir

    await test.step('each pair is the same Block but for where it sends and where its file sits', () => {
      const nodes = fixture.workflow.nodes as Node[]
      const byId = (id: string): Node => nodes.find((node) => node.id === id) as Node
      for (const [leg, pair] of Object.entries(PAIRS)) {
        const wave = byId(pair.w)
        const remote = byId(pair.r)
        const settings = (node: Node) =>
          Object.fromEntries(Object.entries(node.data.config.values).filter(([key]) => !PLACE_KEYS.has(key)))
        expect(settings(remote), `${leg}: the same settings`).toEqual(settings(wave))
        expect(remote.data.label, `${leg}: the same Name`).toBe(wave.data.label)
        expect(String(wave.data.config.values.url)).toContain('://127.0.0.1:9449/')
        expect(String(remote.data.config.values.url)).toContain('://http-target:9443/')
      }
    })

    testId = await importWithTestData(
      page,
      fixture,
      [
        { folder: 'parity', name: 'payload.json', body: Buffer.from(TESTDATA_PAYLOAD) },
        { folder: 'parity', name: 'part.txt', body: Buffer.from(PART_CONTENT) },
      ],
      { injectSsh: true, injectHttp: true },
    )

    const status = await startRun(page)
    const logs = await finishRun(page, status, BOOKEND, 270_000)
    const vars = await getSessionVariables(page, await getActiveSessionId(page))
    const home = String(sessionValue(vars, 'host_home'))
    const hostDir = String(sessionValue(vars, 'host_dir'))

    await test.step('Max Size cuts both replies the same and warns once per Block', () => {
      expect(out(vars, 'r', 'cap', 'status_code')).toBe(200)
      expect(out(vars, 'r', 'cap', 'body')).toBe(out(vars, 'w', 'cap', 'body'))
      expect(String(out(vars, 'w', 'cap', 'body')).length).toBe(20)
      expect(out(vars, 'r', 'cap', 'size')).toBe(out(vars, 'w', 'cap', 'size'))
      expect(out(vars, 'r', 'cap', 'sha256')).toBe(out(vars, 'w', 'cap', 'sha256'))
      const warnings = logs.filter((text) => CAP_WARN.test(text))
      expect(warnings, logs.join('\n')).toHaveLength(2)
      expect(warnings[1]).toBe(warnings[0])
    })

    await test.step('Retry Count with its own Retryable Codes reaches the third attempt on both', () => {
      for (const side of ['w', 'r'] as const) {
        expect(out(vars, side, 'retry', 'status_code')).toBe(200)
        expect(JSON.parse(String(out(vars, side, 'retry', 'body')))).toEqual({
          attempt: 3,
          fail_count: 2,
          message: 'Success after retries',
        })
      }
      expect(out(vars, 'r', 'retry', 'sha256')).toBe(out(vars, 'w', 'retry', 'sha256'))
      expect(out(vars, 'r', 'retry', 'size')).toBe(out(vars, 'w', 'retry', 'size'))
    })

    await test.step('Max Redirects follows its count and stops past it with the same error', () => {
      for (const side of ['w', 'r'] as const) {
        expect(out(vars, side, 'redir', 'status_code')).toBe(200)
        expect(String(out(vars, side, 'redir', 'final_url'))).toMatch(/\/redirect\/0$/)
      }
      expect(out(vars, 'r', 'redir', 'sha256')).toBe(out(vars, 'w', 'redir', 'sha256'))
      const waveError = sessionValue(vars, 'w_redirover_err') as { message?: string }
      const remoteError = sessionValue(vars, 'r_redirover_err') as { message?: string }
      expect(String(waveError?.message ?? '').length, 'WAVE stops past Max Redirects').toBeGreaterThan(0)
      expect(remoteError?.message, 'the remote host stops past Max Redirects the same way').toBe(waveError?.message)
      expect(logs).toContain('r_redirover-caught')
    })

    await test.step('Form, Multipart and File bodies reach the server the same from both places', () => {
      for (const side of ['w', 'r'] as const) {
        const form = echoed(vars, side, 'form')
        expect(form).toEqual({ body: 'username=alice&scope=orders+read', type: 'application/x-www-form-urlencoded' })
        const multi = echoed(vars, side, 'multi')
        expect(multi.type).toMatch(/^multipart\/form-data; boundary=/)
        expect(multi.body).toContain('name="meta"')
        expect(multi.body).toContain('{"kind":"report"}')
        expect(multi.body).toContain('filename="part.txt"')
        expect(multi.body).toContain(PART_CONTENT)
        expect(echoed(vars, side, 'filetd')).toEqual({ body: TESTDATA_PAYLOAD, type: 'application/json' })
        expect(echoed(vars, side, 'filehost')).toEqual({ body: HOST_PAYLOAD, type: 'application/json' })
      }
    })

    await test.step('File response writes where the Block runs, named or auto-named', () => {
      const named = `/parity/${token}/report-${token}.json`
      const placed = `/parity/${token}/download.json`
      expect(out(vars, 'w', 'dlauto', 'body')).toBe(`artifact://report-${token}.json`)
      expect(out(vars, 'r', 'dlauto', 'body')).toBe(`${home}/report-${token}.json`)
      expect(out(vars, 'w', 'dlpath', 'body')).toBe('artifact://parity-download.json')
      expect(out(vars, 'r', 'dlpath', 'body')).toBe(`${hostDir}/download.json`)
      for (const side of ['w', 'r'] as const) {
        expect(out(vars, side, 'dlauto', 'sha256')).toBe(sha256(catchAll(named)))
        expect(out(vars, side, 'dlauto', 'size')).toBe(Buffer.byteLength(catchAll(named)))
        expect(out(vars, side, 'dlpath', 'sha256')).toBe(sha256(catchAll(placed)))
        expect(out(vars, side, 'dlpath', 'size')).toBe(Buffer.byteLength(catchAll(placed)))
      }
      const sums = String(sessionValue(vars, 'host_sums'))
      expect(sums).toContain(`${sha256(catchAll(placed))}  ${hostDir}/download.json`)
      expect(sums).toContain(`${sha256(catchAll(named))}  ${home}/report-${token}.json`)
    })

    await test.step('an artifact:// File Path on the remote host fails at run time', () => {
      const error = sessionValue(vars, 'r_dlart_err') as { message?: string }
      expect(String(error?.message ?? '')).toContain(ARTIFACT_REFUSAL)
      expect(logs).toContain('r_dlart-caught')
    })

    await test.step('size, sha256 and trace are set on both sides', () => {
      for (const leg of ['cap', 'retry', 'redir', 'form', 'multi', 'filetd', 'filehost', 'dlauto', 'dlpath']) {
        expect(traceKeys(vars, 'r', leg), `${leg}: the trace holds the same parts`).toEqual(traceKeys(vars, 'w', leg))
        expect(traceKeys(vars, 'w', leg).length, `${leg}: the trace is set`).toBeGreaterThan(0)
        // HTTP-12: File mode fills sha256; Body mode leaves it empty, on WAVE and on the host alike.
        const digest = leg.startsWith('dl') ? /^[0-9a-f]{64}$/ : /^$/
        for (const side of ['w', 'r'] as const) {
          expect(String(out(vars, side, leg, 'sha256')), `${side}_${leg}_sha256`).toMatch(digest)
        }
      }
      for (const leg of ['form', 'multi', 'filetd', 'filehost']) {
        for (const side of ['w', 'r'] as const) {
          const body = String(out(vars, side, leg, 'body'))
          expect(out(vars, side, leg, 'size'), `${side}_${leg}_size`).toBe(Buffer.byteLength(body))
          expect(out(vars, side, leg, 'sha256'), `${side}_${leg}_sha256`).toBe('')
        }
      }
      expect(logs).toContain(`http-parity w=200 r=200 ${BOOKEND}`)
    })
  })
})
