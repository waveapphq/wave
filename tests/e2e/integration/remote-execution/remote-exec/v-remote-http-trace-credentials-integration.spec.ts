/** V-REMOTE-HTTP-TRACE-CREDENTIALS-INTEGRATION: an HTTP Block on a remote host masks credential headers in its Trace and the console (REQ-3.4.1.4, HTTP-15). */

import fs from 'node:fs'
import path from 'node:path'
import { test, expect } from '../../../helpers/playwright-fixtures'
import {
  getActiveSessionId,
  getSessionVariables,
  importValidateAndNavigate,
  sessionValue,
  type SessionVariables,
} from '../../../helpers/fixture-import'
import { finishRun, startRun } from '../../../helpers/k8s-run'
import { formatEntries, recordRuns, runEntries, setRunLogLevel, type LogEntry } from '../../../helpers/log-reader'
import { expectNoSecret, SECRET_MASK } from '../../../helpers/secret-canary'
import { deleteTest } from '../../block-settings/file-picker/picker'
import { newToken, withToken } from '../../../functional/script-blocks/shell-blocks/shell-helpers'

const BOOKEND = 'remote-trace-done'
const BASIC = Buffer.from('svc:rtr-p4ss-canary-61').toString('base64')
const REVEALED_KEY = 'rtr-k3y-canary-66'
/** Every credential the Blocks send and do not reveal, as it stands in its header. */
const HIDDEN = [
  BASIC,
  'rtr-k3y-canary-62',
  'rtr-t0ken-canary-63',
  'rtr-c00kie-canary-64',
  'rtr-t0ken-canary-65',
]

type Headers = Array<[string, string]>
type Hop = { kind: string; request: { headers: Headers }; response: { headers: Headers } }

function hopsOf(vars: SessionVariables, leg: string): Hop[] {
  return (sessionValue(vars, `${leg}_trace`) as { hops: Hop[] }).hops
}

/** One header's value on each hop that carries it, in order. */
function hopValues(hops: Hop[], side: 'request' | 'response', name: string): string[] {
  return hops.flatMap((hop) =>
    hop[side].headers.filter(([header]) => header.toLowerCase() === name).map(([, value]) => value),
  )
}

/** The one Outputs line the named HTTP Block logged. */
function outputsLine(entries: LogEntry[], block: string): string {
  const lines = entries.filter((entry) => entry.source === `HTTP : ${block}` && entry.message.startsWith('Outputs:'))
  expect(lines, `"${block}" logs its outputs once.\n${formatEntries(entries)}`).toHaveLength(1)
  return lines[0].message
}

test.describe('V-REMOTE-HTTP-TRACE-CREDENTIALS-INTEGRATION', () => {
  let testId: string | undefined

  test.afterAll(async ({ request }) => {
    if (testId) await deleteTest(request, testId)
  })

  test('credential headers are sent as they are and masked in the Trace and the console', async ({ page }) => {
    test.setTimeout(180_000)
    const raw = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, 'fixture-trace-credentials.json'), 'utf-8'),
    ) as Record<string, unknown>
    testId = await importValidateAndNavigate(page, withToken(raw, newToken()), { injectSsh: true, rejectRepairs: true })
    await recordRuns(page)
    await setRunLogLevel(page, 'DEBUG')

    const logs = await finishRun(page, await startRun(page), BOOKEND)
    const vars = await getSessionVariables(page, await getActiveSessionId(page))

    await test.step('the server got the real headers, through the redirect and the retry', () => {
      expect(logs).toContain(`sent basic=True apikey=True statuses=200,200,200,200,200 ${BOOKEND}`)
      expect(hopsOf(vars, 'basic').map((hop) => hop.kind)).toEqual(['redirect', 'final'])
      expect(hopsOf(vars, 'typed').map((hop) => hop.kind)).toEqual(['retry', 'final'])
    })

    await test.step('the Trace masks each credential header on every hop, both ways', () => {
      expect(hopValues(hopsOf(vars, 'basic'), 'request', 'authorization')).toEqual([SECRET_MASK, SECRET_MASK])
      expect(hopValues(hopsOf(vars, 'apikey'), 'request', 'x-api-key')).toEqual([SECRET_MASK])
      expect(hopValues(hopsOf(vars, 'typed'), 'request', 'authorization')).toEqual([SECRET_MASK, SECRET_MASK])
      expect(hopValues(hopsOf(vars, 'cookie'), 'request', 'cookie')).toEqual([SECRET_MASK])
      expect(hopValues(hopsOf(vars, 'cookie'), 'response', 'set-cookie')).toEqual([SECRET_MASK])
      expect(hopValues(hopsOf(vars, 'reveal'), 'request', 'authorization')).toEqual([SECRET_MASK])
    })

    await test.step('the console at DEBUG holds no credential, and the revealed field stays readable', async () => {
      const entries = await runEntries(page)
      for (const block of ['Basic auth', 'API key auth', 'Typed header', 'Cookie']) {
        expect(outputsLine(entries, block), `"${block}" logs its Trace`).toContain('"trace"')
      }
      expect(outputsLine(entries, 'Revealed key')).toContain(REVEALED_KEY)
      expectNoSecret(entries.map((entry) => entry.message).join('\n'), 'console at DEBUG', HIDDEN)
    })
  })
})
