/** HTTPS close at once: a reply the server sends right before it closes is read (REQ-3.4.1.4). */

import fs from 'fs'
import path from 'path'
import tls from 'node:tls'
import { test, expect } from '../../../helpers/playwright-fixtures'
import {
  getActiveSessionId,
  getSessionVariables,
  importValidateAndNavigate,
  sessionValue,
} from '../../../helpers/fixture-import'
import { expectNodesSuccess, finishRun, startRun } from '../../../helpers/k8s-run'

const CERTS_DIR = path.resolve(__dirname, '../../../simulators/https/certs')
const BOOKEND = 'close-at-once-done'

const LEN_BODY = '{"reply":"http10-with-length"}'
const EOF_BODY = '{"reply":"http10-ends-at-close"}'
const CLOSE_BODY = '{"reply":"http11-connection-close"}'

const NODE = {
  http10Len: '28eb95a7-51fc-55ce-a48e-4396fceb095f',
  http10Eof: '091a7e6b-d2b9-5cf5-ae89-eb67953964d8',
  http11Close: '43069714-ca89-5943-86b9-90776298c698',
  logDone: '02aa78da-fab0-5b74-9b39-3c45578f734c',
} as const

type Reply = { head: string; body: string; close: 'abrupt' | 'notify' }

interface CloseServer {
  base: string
  /** The request line of every request the server read, in order. */
  requests: string[]
  stop: () => Promise<void>
}

/** A TLS server that answers one request per connection and closes right after its reply. */
async function startCloseServer(replies: Record<string, Reply>): Promise<CloseServer> {
  const requests: string[] = []
  const server = tls.createServer({
    key: fs.readFileSync(path.join(CERTS_DIR, 'server.key')),
    cert: fs.readFileSync(path.join(CERTS_DIR, 'server.crt')),
  })
  server.on('secureConnection', (socket) => {
    let seen = ''
    socket.on('error', () => socket.destroy())
    socket.on('data', (chunk: Buffer) => {
      seen += chunk.toString('latin1')
      if (!seen.includes('\r\n\r\n')) return
      const line = seen.split('\r\n')[0]
      requests.push(line)
      const target = line.split(' ')[1] ?? '/'
      const reply = replies[target] ?? { head: 'HTTP/1.0 404 Not Found\r\n\r\n', body: '', close: 'abrupt' }
      socket.removeAllListeners('data')
      if (reply.close === 'notify') {
        socket.end(reply.head + reply.body)
      } else {
        socket.write(reply.head + reply.body, () => socket.destroy())
      }
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const port = (server.address() as { port: number }).port
  return {
    base: `https://127.0.0.1:${port}`,
    requests,
    stop: () => new Promise((resolve) => server.close(() => resolve())),
  }
}

/** What a plain TLS client reads from the server: the raw reply up to the close. */
async function rawReply(base: string, target: string): Promise<string> {
  const port = Number(new URL(base).port)
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    const ca = fs.readFileSync(path.join(CERTS_DIR, 'ca.pem'))
    const socket = tls.connect({ host: '127.0.0.1', port, ca }, () => {
      socket.write(`GET ${target} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n\r\n`)
    })
    socket.on('data', (chunk: Buffer) => chunks.push(chunk))
    socket.on('error', reject)
    socket.on('close', () => resolve(Buffer.concat(chunks).toString('utf-8')))
  })
}

const length = (body: string): number => Buffer.byteLength(body)

let http10: CloseServer
let closing: CloseServer

test.describe('HTTPS close at once', () => {
  test.beforeAll(async () => {
    http10 = await startCloseServer({
      '/len': {
        head: `HTTP/1.0 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${length(LEN_BODY)}\r\n\r\n`,
        body: LEN_BODY,
        close: 'abrupt',
      },
      '/eof': {
        head: 'HTTP/1.0 200 OK\r\nContent-Type: application/json\r\n\r\n',
        body: EOF_BODY,
        close: 'abrupt',
      },
    })
    closing = await startCloseServer({
      '/close': {
        head:
          'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\n' +
          `Content-Length: ${length(CLOSE_BODY)}\r\n\r\n`,
        body: CLOSE_BODY,
        close: 'notify',
      },
    })
  })

  test.afterAll(async () => {
    await http10?.stop()
    await closing?.stop()
  })

  test('HTTP/1.0 and Connection: close replies pass with their body on WAVE', async ({ page }) => {
    test.setTimeout(120_000)

    await test.step('each server sends its reply and closes, as a plain TLS client reads it', async () => {
      expect(await rawReply(http10.base, '/len')).toBe(
        `HTTP/1.0 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${length(LEN_BODY)}\r\n\r\n${LEN_BODY}`,
      )
      expect(await rawReply(http10.base, '/eof')).toBe(
        `HTTP/1.0 200 OK\r\nContent-Type: application/json\r\n\r\n${EOF_BODY}`,
      )
      const close = await rawReply(closing.base, '/close')
      expect(close).toContain('Connection: close\r\n')
      expect(close.endsWith(`\r\n\r\n${CLOSE_BODY}`)).toBe(true)
      http10.requests.length = 0
      closing.requests.length = 0
    })

    const fixture = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, 'fixture-close-at-once.json'), 'utf-8'),
    ) as Record<string, any>
    fixture.variables.http10_base.value = http10.base
    fixture.variables.close_base.value = closing.base
    await importValidateAndNavigate(page, fixture)

    const status = await startRun(page)
    const logs = await finishRun(page, status, BOOKEND, 60_000)

    await test.step('every HTTP Block passed and holds the reply', async () => {
      await expectNodesSuccess(page, Object.values(NODE))
      const vars = await getSessionVariables(page, await getActiveSessionId(page))
      expect(sessionValue(vars, 'h10_status')).toBe(200)
      expect(sessionValue(vars, 'h10_body')).toBe(LEN_BODY)
      expect(sessionValue(vars, 'eof_status')).toBe(200)
      expect(sessionValue(vars, 'eof_body')).toBe(EOF_BODY)
      expect(sessionValue(vars, 'close_status')).toBe(200)
      expect(sessionValue(vars, 'close_body')).toBe(CLOSE_BODY)
      expect(logs).toContain(`close-at-once len=200 eof=200 close=200 ${BOOKEND}`)
    })

    await test.step('each Block sent its request once', () => {
      expect(http10.requests).toEqual(['GET /len HTTP/1.1', 'GET /eof HTTP/1.1'])
      expect(closing.requests).toEqual(['GET /close HTTP/1.1'])
    })
  })
})
