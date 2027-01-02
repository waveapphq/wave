/** HTTPS download speed and WAVE's own speed during a download, on TLS servers the spec starts (REQ-3.4.1.4). */

import fs from 'fs'
import path from 'path'
import tls from 'node:tls'
import { createHash, randomBytes } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import { test, expect } from '../../../helpers/playwright-fixtures'
import {
  getActiveSessionId,
  getSessionVariables,
  importValidateAndNavigate,
  sessionValue,
} from '../../../helpers/fixture-import'
import { finishRun, startRun } from '../../../helpers/k8s-run'
import { blockDurationMs, recordRuns, runTexts, setRunLogLevel } from '../../../helpers/log-reader'
import { pollFor } from '../../../helpers/poll'
import { BACKEND_URL } from '../../../helpers/config'

const CERTS_DIR = path.resolve(__dirname, '../../../simulators/https/certs')
const CA_PEM = fs.readFileSync(path.join(CERTS_DIR, 'ca.pem'), 'utf-8')

const MIB = 1024 * 1024
const DOWNLOAD_BYTES = 32 * MIB
const PACED_BYTES = 20 * MIB
const PACED_BYTES_PER_SECOND = 4 * MIB
const PACED_MS = (PACED_BYTES / PACED_BYTES_PER_SECOND) * 1000
const CHUNK_BYTES = 256 * 1024

/** Each download must finish under this (REQ-3.4.1.4). */
const DOWNLOAD_BOUND_MS = 8_000
const IDLE_CALLS = 40
const HEALTH_GAP_MS = 50

const BOOKEND = 'https-throughput-done'
const PACED_BOOKEND = 'https-paced-done'

const GCM = 'TLS_AES_128_GCM_SHA256'
const CHACHA = 'TLS_CHACHA20_POLY1305_SHA256'
const CBC = 'ECDHE-RSA-AES128-SHA256'

const BLOCK = {
  gcmFile: 'AES-128-GCM file',
  chachaFile: 'ChaCha20 file',
  cbcFile: 'AES-128-CBC file',
  gcmBody: 'AES-128-GCM body',
} as const

type ServerTls = Pick<tls.TlsOptions, 'minVersion' | 'maxVersion' | 'ciphers'>

interface Transfer {
  target: string
  protocol: string
  cipher: string
  startedAt: number
  endedAt: number | null
  /** The server was still sending when its cut time came, and closed the connection. */
  cut: boolean
}

interface BlobServer {
  base: string
  transfers: Transfer[]
  stop: () => Promise<void>
}

/** ASCII text of the given size that does not compress. */
const asciiPayload = (bytes: number): Buffer =>
  Buffer.from(randomBytes((bytes / 4) * 3).toString('base64'), 'ascii')

const sha256 = (data: Buffer | string): string => createHash('sha256').update(data).digest('hex')

/** Resolve on the socket's next drain, or at once when it closes. */
function drained(socket: tls.TLSSocket): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      socket.off('drain', done)
      socket.off('close', done)
      resolve()
    }
    socket.on('drain', done)
    socket.on('close', done)
  })
}

/** A TLS server that answers every GET with the payload, paced when asked, and cuts a transfer still sending after `cutAfterMs`. */
async function startBlobServer(opts: {
  tls: ServerTls
  payload: Buffer
  bytesPerSecond?: number
  cutAfterMs: number
}): Promise<BlobServer> {
  const transfers: Transfer[] = []
  const sockets = new Set<tls.TLSSocket>()
  const server = tls.createServer({
    key: fs.readFileSync(path.join(CERTS_DIR, 'server.key')),
    cert: fs.readFileSync(path.join(CERTS_DIR, 'server.crt')),
    ...opts.tls,
  })

  async function send(socket: tls.TLSSocket, transfer: Transfer): Promise<void> {
    socket.write(
      'HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nConnection: close\r\n' +
        `Content-Length: ${opts.payload.length}\r\n\r\n`,
    )
    for (let index = 0; index * CHUNK_BYTES < opts.payload.length; index++) {
      if (socket.destroyed) return
      if (opts.bytesPerSecond) {
        const due = transfer.startedAt + ((index * CHUNK_BYTES) / opts.bytesPerSecond) * 1000
        if (due > Date.now()) await pause(due - Date.now())
      }
      const chunk = opts.payload.subarray(index * CHUNK_BYTES, (index + 1) * CHUNK_BYTES)
      if (!socket.write(chunk)) await drained(socket)
    }
    if (!socket.destroyed) socket.end(() => (transfer.endedAt = Date.now()))
  }

  server.on('secureConnection', (socket: tls.TLSSocket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => socket.destroy())
    let seen = ''
    const onData = (chunk: Buffer) => {
      seen += chunk.toString('latin1')
      if (!seen.includes('\r\n\r\n')) return
      socket.off('data', onData)
      const transfer: Transfer = {
        target: seen.split('\r\n')[0].split(' ')[1] ?? '/',
        protocol: socket.getProtocol() ?? '',
        cipher: socket.getCipher().name,
        startedAt: Date.now(),
        endedAt: null,
        cut: false,
      }
      transfers.push(transfer)
      const timer = setTimeout(() => {
        if (transfer.endedAt !== null) return
        transfer.cut = true
        socket.destroy()
      }, opts.cutAfterMs)
      socket.on('close', () => clearTimeout(timer))
      void send(socket, transfer)
    }
    socket.on('data', onData)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const port = (server.address() as { port: number }).port
  return {
    base: `https://127.0.0.1:${port}`,
    transfers,
    stop: () => {
      for (const socket of sockets) socket.destroy()
      return new Promise((resolve) => server.close(() => resolve()))
    },
  }
}

/** What a plain TLS client that trusts the CA reads: the negotiated suite, the body's size and hash, the time it took. */
async function plainDownload(
  base: string,
  target: string,
): Promise<{ protocol: string; cipher: string; bytes: number; sha: string; ms: number }> {
  const port = Number(new URL(base).port)
  const started = Date.now()
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let protocol = ''
    let cipher = ''
    const socket = tls.connect({ host: '127.0.0.1', port, ca: CA_PEM }, () => {
      protocol = socket.getProtocol() ?? ''
      cipher = socket.getCipher().name
      socket.write(`GET ${target} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n\r\n`)
    })
    socket.on('data', (chunk: Buffer) => chunks.push(chunk))
    socket.on('error', reject)
    socket.on('close', () => {
      const raw = Buffer.concat(chunks)
      const body = raw.subarray(raw.indexOf('\r\n\r\n') + 4)
      resolve({ protocol, cipher, bytes: body.length, sha: sha256(body), ms: Date.now() - started })
    })
  })
}

/** One backend health call's round trip in milliseconds. */
async function healthMs(): Promise<number> {
  const started = performance.now()
  const response = await fetch(`${BACKEND_URL}/health`)
  await response.arrayBuffer()
  expect(response.ok, `GET /health answered ${response.status}`).toBe(true)
  return performance.now() - started
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[sorted.length >> 1]
}

const loadFixture = (name: string): Record<string, any> =>
  JSON.parse(fs.readFileSync(path.resolve(__dirname, name), 'utf-8')) as Record<string, any>

const facts = (server: BlobServer): string[][] =>
  server.transfers.map((transfer) => [transfer.target, transfer.protocol, transfer.cipher])

const download = asciiPayload(DOWNLOAD_BYTES)
const downloadSha = sha256(download)
const pacedPayload = asciiPayload(PACED_BYTES)
const pacedSha = sha256(pacedPayload)

let gcm: BlobServer
let chacha: BlobServer
let cbc: BlobServer
let paced: BlobServer

test.describe('HTTPS download speed', () => {
  test.beforeAll(async () => {
    gcm = await startBlobServer({
      tls: { minVersion: 'TLSv1.3', maxVersion: 'TLSv1.3', ciphers: GCM },
      payload: download,
      cutAfterMs: DOWNLOAD_BOUND_MS,
    })
    chacha = await startBlobServer({
      tls: { minVersion: 'TLSv1.3', maxVersion: 'TLSv1.3', ciphers: CHACHA },
      payload: download,
      cutAfterMs: DOWNLOAD_BOUND_MS,
    })
    cbc = await startBlobServer({
      tls: { minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2', ciphers: CBC },
      payload: download,
      cutAfterMs: DOWNLOAD_BOUND_MS,
    })
    paced = await startBlobServer({
      tls: { minVersion: 'TLSv1.3', maxVersion: 'TLSv1.3', ciphers: GCM },
      payload: pacedPayload,
      bytesPerSecond: PACED_BYTES_PER_SECOND,
      cutAfterMs: 60_000,
    })
  })

  test.afterAll(async () => {
    await gcm?.stop()
    await chacha?.stop()
    await cbc?.stop()
    await paced?.stop()
  })

  test('HTTPS download speed, three suites: 32 MB in under 8 s in file and body mode', async ({
    page,
  }) => {
    test.setTimeout(300_000)

    await test.step('each server sends the 32 MB on its one suite, as a plain TLS client reads it', async () => {
      const cases: Array<[BlobServer, string, string]> = [
        [gcm, 'TLSv1.3', GCM],
        [chacha, 'TLSv1.3', CHACHA],
        [cbc, 'TLSv1.2', CBC],
      ]
      for (const [server, protocol, cipher] of cases) {
        const read = await plainDownload(server.base, '/probe.txt')
        expect([read.protocol, read.cipher, read.bytes, read.sha]).toEqual([
          protocol,
          cipher,
          DOWNLOAD_BYTES,
          downloadSha,
        ])
        server.transfers.length = 0
      }
    })

    const fixture = loadFixture('fixture-throughput.json')
    fixture.variables.gcm_base.value = gcm.base
    fixture.variables.chacha_base.value = chacha.base
    fixture.variables.cbc_base.value = cbc.base
    fixture.variables.https_ca.value = CA_PEM
    await importValidateAndNavigate(page, fixture)
    await recordRuns(page)
    await setRunLogLevel(page, 'DEBUG')

    const status = await startRun(page)
    await expect(status).not.toHaveAttribute('data-status', 'running', { timeout: 240_000 })

    const cut = [gcm, chacha, cbc].flatMap((server) =>
      server.transfers.filter((transfer) => transfer.cut).map((transfer) => transfer.target),
    )
    expect(cut, `downloads still sending ${DOWNLOAD_BOUND_MS} ms after their request`).toEqual([])

    const logs = await finishRun(page, status, BOOKEND, 30_000)
    const all = logs.join('\n')

    await test.step('each Block finishes in under 8 s', async () => {
      const texts = await runTexts(page)
      for (const name of [BLOCK.gcmFile, BLOCK.chachaFile, BLOCK.cbcFile, BLOCK.gcmBody]) {
        const ms = blockDurationMs(texts, name)
        expect(ms, `'${name}' took ${ms} ms.\n${all}`).toBeLessThan(DOWNLOAD_BOUND_MS)
      }
    })

    await test.step('each Block ran on its suite', () => {
      expect(facts(gcm)).toEqual([
        ['/gcm-file.txt', 'TLSv1.3', GCM],
        ['/gcm-body.txt', 'TLSv1.3', GCM],
      ])
      expect(facts(chacha)).toEqual([['/chacha-file.txt', 'TLSv1.3', CHACHA]])
      expect(facts(cbc)).toEqual([['/cbc-file.txt', 'TLSv1.2', CBC]])
    })

    await test.step('every download and the body hold the 32 MB the server sent', async () => {
      const vars = await getSessionVariables(page, await getActiveSessionId(page))
      for (const key of ['gcm', 'chacha', 'cbc']) {
        expect(sessionValue(vars, `${key}_status`)).toBe(200)
        expect(sessionValue(vars, `${key}_size`)).toBe(DOWNLOAD_BYTES)
        expect(sessionValue(vars, `${key}_sha`)).toBe(downloadSha)
      }
      expect(sessionValue(vars, 'body_status')).toBe(200)
      expect(sessionValue(vars, 'body_size')).toBe(DOWNLOAD_BYTES)
      expect(sha256(sessionValue(vars, 'body_text') as string)).toBe(downloadSha)
      expect(logs).toContain(
        `https-throughput gcm=${DOWNLOAD_BYTES} chacha=${DOWNLOAD_BYTES} cbc=${DOWNLOAD_BYTES} body=${DOWNLOAD_BYTES} ${BOOKEND}`,
      )
    })
  })

  test('WAVE keeps its speed during a download: health calls stay under 2 times idle plus 3 ms', async ({
    page,
  }) => {
    test.setTimeout(300_000)

    await test.step('the paced server sends 20 MB at about 4 MB/s on TLS 1.3 AES-128-GCM', async () => {
      const read = await plainDownload(paced.base, '/probe.txt')
      expect([read.protocol, read.cipher, read.bytes, read.sha]).toEqual([
        'TLSv1.3',
        GCM,
        PACED_BYTES,
        pacedSha,
      ])
      expect(read.ms, 'the pacing holds the transfer to about 4 MB/s').toBeGreaterThanOrEqual(PACED_MS * 0.9)
      paced.transfers.length = 0
    })

    const fixture = loadFixture('fixture-throughput-paced.json')
    fixture.variables.paced_base.value = paced.base
    fixture.variables.https_ca.value = CA_PEM
    await importValidateAndNavigate(page, fixture)
    await recordRuns(page)
    await setRunLogLevel(page, 'DEBUG')

    const idle: number[] = []
    for (let call = 0; call < IDLE_CALLS; call++) {
      idle.push(await healthMs())
      await pause(HEALTH_GAP_MS)
    }
    const idleMedian = median(idle)

    const status = await startRun(page)
    const transfer = await pollFor(async () => paced.transfers[0], {
      timeout: 60_000,
      intervals: [20],
      message: 'the HTTP Block reaches the paced server',
    })
    const during: number[] = []
    while (transfer.endedAt === null && !transfer.cut && Date.now() < transfer.startedAt + PACED_MS) {
      during.push(await healthMs())
      await pause(HEALTH_GAP_MS)
    }
    expect(during.length, 'enough health calls ran during the transfer').toBeGreaterThanOrEqual(20)

    const bound = 2 * idleMedian + 3
    expect(
      median(during),
      `health median during the transfer, idle median ${idleMedian.toFixed(2)} ms over ${during.length} calls`,
    ).toBeLessThan(bound)

    const logs = await finishRun(page, status, PACED_BOOKEND, 120_000)

    await test.step('the download ran on TLS 1.3 AES-128-GCM and holds the 20 MB', async () => {
      expect(facts(paced)).toEqual([['/paced-file.txt', 'TLSv1.3', GCM]])
      const vars = await getSessionVariables(page, await getActiveSessionId(page))
      expect(sessionValue(vars, 'paced_status')).toBe(200)
      expect(sessionValue(vars, 'paced_size')).toBe(PACED_BYTES)
      expect(sessionValue(vars, 'paced_sha')).toBe(pacedSha)
      expect(logs).toContain(`https-paced size=${PACED_BYTES} ${PACED_BOOKEND}`)
    })
  })
})
