/** IPv6 target through a proxy: the address reaches the proxy in brackets (REQ-3.4.3.9). */

import fs from 'fs'
import path from 'path'
import net from 'node:net'
import https from 'node:https'
import { test, expect, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import {
  getActiveSessionId,
  getSessionVariables,
  importValidateAndNavigate,
  sessionValue,
} from '../../../helpers/fixture-import'
import { expectNodesSuccess, finishRun, startRun } from '../../../helpers/k8s-run'
import { resetNetworkSettings } from '../../../helpers/network-settings'

const CERTS_DIR = path.resolve(__dirname, '../../../simulators/https/certs')
const BOOKEND = 'ipv6-proxy-done'
const PLAIN_REPLY = 'ipv6-plain-answered-by-the-proxy'
const TLS_REPLY = 'ipv6-tls-answered-through-the-tunnel'

const NODE = {
  plain: '03b016bc-7cd8-58e5-88f7-3f1c68f3b58c',
  tls: '0e991f27-fa56-538b-be88-be370777125f',
  logDone: '279ec853-fd1d-506d-9184-9d899ad51a1e',
} as const

/** The head of one request the proxy read: its request line and its Host header. */
interface ProxyRequest {
  line: string
  host: string | undefined
}

interface RecordingProxy {
  port: number
  requests: ProxyRequest[]
  stop: () => Promise<void>
}

/** A TLS server on IPv4 that the proxy tunnels every CONNECT to, whatever address it names. */
async function startTlsServer(): Promise<{ port: number; stop: () => Promise<void> }> {
  const server = https.createServer(
    {
      key: fs.readFileSync(path.join(CERTS_DIR, 'server.key')),
      cert: fs.readFileSync(path.join(CERTS_DIR, 'server.crt')),
    },
    (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Length': Buffer.byteLength(TLS_REPLY) })
      res.end(TLS_REPLY)
    },
  )
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    port: (server.address() as net.AddressInfo).port,
    stop: () => new Promise((resolve) => server.close(() => resolve())),
  }
}

/** A forward proxy on IPv4 that records each request head and answers by itself. */
async function startRecordingProxy(tunnelPort: number): Promise<RecordingProxy> {
  const requests: ProxyRequest[] = []
  const open = new Set<net.Socket>()
  const server = net.createServer((client) => {
    open.add(client)
    client.on('close', () => open.delete(client))
    client.on('error', () => client.destroy())
    let head = Buffer.alloc(0)
    const onData = (chunk: Buffer): void => {
      head = Buffer.concat([head, chunk])
      const end = head.indexOf('\r\n\r\n')
      if (end < 0) return
      client.off('data', onData)
      const lines = head.subarray(0, end).toString('latin1').split('\r\n')
      const hostLine = lines.slice(1).find((line) => line.toLowerCase().startsWith('host:'))
      requests.push({ line: lines[0], host: hostLine?.slice(hostLine.indexOf(':') + 1).trim() })
      const rest = head.subarray(end + 4)
      if (lines[0].startsWith('CONNECT ')) {
        const upstream = net.connect(tunnelPort, '127.0.0.1', () => {
          client.write('HTTP/1.1 200 Connection established\r\n\r\n')
          if (rest.length > 0) upstream.write(rest)
          client.pipe(upstream)
          upstream.pipe(client)
        })
        upstream.on('error', () => client.destroy())
        client.on('close', () => upstream.destroy())
        return
      }
      client.end(
        `HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(PLAIN_REPLY)}\r\n` +
          `Connection: close\r\n\r\n${PLAIN_REPLY}`,
      )
    }
    client.on('data', onData)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    port: (server.address() as net.AddressInfo).port,
    requests,
    stop: () =>
      new Promise((resolve) => {
        for (const socket of open) socket.destroy()
        server.close(() => resolve())
      }),
  }
}

/** Save a Custom proxy that sends only the two IPv6 targets, local addresses included, through the recorder. */
async function saveProxy(
  request: APIRequestContext,
  proxyPort: number,
  entries: string[],
): Promise<void> {
  const response = await request.patch(`${BACKEND_URL}/network/proxy`, {
    data: {
      enabled: true,
      source: 'custom',
      host: '127.0.0.1',
      port: proxyPort,
      list_mode: 'only',
      entries: entries.map((address) => ({ kind: 'exact', address })),
      proxy_local_addresses: true,
    },
  })
  expect(response.status(), `PATCH /network/proxy answered ${await response.text()}`).toBe(200)
}

let tlsServer: { port: number; stop: () => Promise<void> }
let proxy: RecordingProxy
const PLAIN_PORT = 8443

test.describe('HTTP Block with an IPv6 target through a proxy', () => {
  test.beforeAll(async () => {
    tlsServer = await startTlsServer()
    proxy = await startRecordingProxy(tlsServer.port)
  })

  test.afterAll(async () => {
    await proxy?.stop()
    await tlsServer?.stop()
  })

  test.beforeEach(async () => {
    await resetNetworkSettings(BACKEND_URL)
  })

  test.afterEach(async () => {
    await resetNetworkSettings(BACKEND_URL)
  })

  test('the CONNECT line, the Host header and the absolute request line bracket the address', async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000)
    const plainUrl = `http://[::1]:${PLAIN_PORT}/ipv6-plain`
    const tlsUrl = `https://[::1]:${tlsServer.port}/ipv6-tls`
    const plainOrigin = `http://[::1]:${PLAIN_PORT}`
    const tlsOrigin = `https://[::1]:${tlsServer.port}`

    await test.step('the saved proxy sends the two IPv6 origins, local addresses included', async () => {
      await saveProxy(request, proxy.port, [plainOrigin, tlsOrigin])
      const saved = await (await request.get(`${BACKEND_URL}/network/proxy`)).json()
      expect(saved).toMatchObject({
        enabled: true,
        source: 'custom',
        host: '127.0.0.1',
        port: proxy.port,
        list_mode: 'only',
        proxy_local_addresses: true,
        entries: [
          { kind: 'exact', address: plainOrigin },
          { kind: 'exact', address: tlsOrigin },
        ],
      })
    })

    const fixture = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, 'fixture-ipv6-target.json'), 'utf-8'),
    ) as Record<string, any>
    fixture.variables.plain_url.value = plainUrl
    fixture.variables.tls_url.value = tlsUrl
    await importValidateAndNavigate(page, fixture)

    const status = await startRun(page)
    await expect(status).not.toHaveAttribute('data-status', 'running', { timeout: 60_000 })

    await test.step('the proxy read the bracketed address on every line', () => {
      expect(proxy.requests).toContainEqual({
        line: `CONNECT [::1]:${tlsServer.port} HTTP/1.1`,
        host: `[::1]:${tlsServer.port}`,
      })
      expect(proxy.requests).toContainEqual({
        line: `GET ${plainUrl} HTTP/1.1`,
        host: `[::1]:${PLAIN_PORT}`,
      })
      expect(proxy.requests, 'one request per Block').toHaveLength(2)
    })

    const logs = await finishRun(page, status, BOOKEND, 30_000)

    await test.step('both Blocks passed with the answer that came through the proxy', async () => {
      await expectNodesSuccess(page, Object.values(NODE))
      const vars = await getSessionVariables(page, await getActiveSessionId(page))
      expect(sessionValue(vars, 'plain_status')).toBe(200)
      expect(sessionValue(vars, 'plain_body')).toBe(PLAIN_REPLY)
      expect(sessionValue(vars, 'tls_status')).toBe(200)
      expect(sessionValue(vars, 'tls_body')).toBe(TLS_REPLY)
      expect(logs).toContain(`ipv6-proxy plain=200 tls=200 ${BOOKEND}`)
    })
  })
})
