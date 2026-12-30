/** MCP helpers for specs: the reset payload, a live listener, endpoint probes, one-shot tool calls and a held client session. */

import { execFileSync, spawn } from 'child_process'
import path from 'path'
import { expect, type Page } from './playwright-fixtures'
import { BACKEND_URL } from './config'
import { BACKEND_DIR } from './spawn-backend'

export const MCP_DEFAULTS = {
  enabled: false,
  until_restart: false,
  port: 8765,
  bind: 'local',
  auth_enabled: false,
  auth_username: '',
  // An empty password clears a stored one.
  auth_password: '',
}

/** Reset MCP settings to defaults (listener stopped, both enablement modes off, no password). */
export async function resetMcpSettings(page: Page): Promise<void> {
  await page.request.put(`${BACKEND_URL}/mcp/settings`, { data: MCP_DEFAULTS })
}

/** Enable the listener until-restart on the given port; returns the endpoint URL. */
export async function enableMcpUntilRestart(page: Page, port: number): Promise<string> {
  const resp = await page.request.put(`${BACKEND_URL}/mcp/settings`, {
    data: { ...MCP_DEFAULTS, until_restart: true, port },
  })
  const body = await resp.json().catch(() => null)
  expect(
    resp.ok(),
    `PUT /mcp/settings failed: ${resp.status()} - ${JSON.stringify(body)}`,
  ).toBeTruthy()

  let url = ''
  await expect
    .poll(
      async () => {
        const status = await (await page.request.get(`${BACKEND_URL}/mcp/status`)).json()
        url = status?.urls?.[0] ?? ''
        return Boolean(status?.running && url)
      },
      { timeout: 15_000, message: 'expected the MCP listener to reach Running' },
    )
    .toBeTruthy()
  return url
}

// ============================================================================
// Endpoint probes
// ============================================================================

const MCP_PROTOCOL_VERSION = '2025-06-18'
const MCP_SESSION_HEADER = 'mcp-session-id'
const MCP_VERSION_HEADER = 'mcp-protocol-version'
const JSON_RPC_HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
}

export interface McpCredentials {
  username: string
  password: string
}

export interface McpEndpointAnswer {
  status: number
  /** `serverInfo.name` of an answered `initialize`. */
  serverName?: string
  /** The `WWW-Authenticate` header of a refused request. */
  wwwAuthenticate?: string
}

export interface McpSessionAnswer {
  status: number
  /** The `error` text of a refused request. */
  error?: string
}

/** The loopback address of the MCP endpoint on `port`. */
export function mcpEndpointUrl(port: number): string {
  return `http://127.0.0.1:${port}/mcp`
}

function authorization(credentials?: McpCredentials): Record<string, string> {
  if (!credentials) return {}
  const pair = `${credentials.username}:${credentials.password}`
  return { authorization: `Basic ${Buffer.from(pair).toString('base64')}` }
}

function isConnectionRefused(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string } }).cause
  return cause?.code === 'ECONNREFUSED'
}

/** The JSON-RPC message of an answer sent as JSON or as one server-sent event. */
function jsonRpcMessage(body: string): Record<string, any> | undefined {
  const event = body.split('\n').find((line) => line.startsWith('data: '))
  try {
    return JSON.parse(event ? event.slice('data: '.length) : body)
  } catch {
    return undefined
  }
}

/** Send one MCP `initialize` to the endpoint on `port`; undefined when nothing listens there. */
export async function askMcpEndpoint(
  port: number,
  credentials?: McpCredentials,
): Promise<McpEndpointAnswer | undefined> {
  const url = mcpEndpointUrl(port)
  const auth = authorization(credentials)
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { ...JSON_RPC_HEADERS, ...auth },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: 'wave-e2e-probe', version: '1.0.0' },
        },
      }),
    })
  } catch (error) {
    if (isConnectionRefused(error)) return undefined
    throw error
  }
  const message = jsonRpcMessage(await response.text())
  const sessionId = response.headers.get(MCP_SESSION_HEADER)
  if (sessionId) {
    // The probe ends its own session, so the Sessions list holds only real clients.
    await fetch(url, {
      method: 'DELETE',
      headers: { ...auth, [MCP_SESSION_HEADER]: sessionId, [MCP_VERSION_HEADER]: MCP_PROTOCOL_VERSION },
    }).catch(() => undefined)
  }
  return {
    status: response.status,
    serverName: message?.result?.serverInfo?.name,
    wwwAuthenticate: response.headers.get('www-authenticate') ?? undefined,
  }
}

/** Send one `tools/list` inside an existing session of the endpoint on `port`. */
export async function askMcpSession(port: number, sessionId: string): Promise<McpSessionAnswer> {
  const response = await fetch(mcpEndpointUrl(port), {
    method: 'POST',
    headers: {
      ...JSON_RPC_HEADERS,
      [MCP_SESSION_HEADER]: sessionId,
      [MCP_VERSION_HEADER]: MCP_PROTOCOL_VERSION,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
  })
  const message = jsonRpcMessage(await response.text())
  const error = typeof message?.error === 'string' ? message.error : undefined
  return { status: response.status, error }
}

// ============================================================================
// One-shot tool calls
// ============================================================================

const TOOL_CLIENT_PATH = path.resolve(__dirname, '../functional/mcp/recipe-authoring/mcp_tool_client.py')

export interface McpToolResult {
  isError: boolean
  payload: Record<string, any>
}

/** The `clientInfo` a client sends in its handshake: a short name and an optional display title. */
export interface McpClientInfo {
  name: string
  title?: string
}

const TOOL_CALL_TIMEOUT_MS = 90_000

function clientEnv(client?: McpClientInfo): NodeJS.ProcessEnv {
  const identity = client
    ? { WAVE_MCP_CLIENT_NAME: client.name, WAVE_MCP_CLIENT_TITLE: client.title ?? '' }
    : {}
  return { ...process.env, ...identity }
}

/** Call one MCP tool on the endpoint at `port` through the one-shot SDK client; returns its envelope. */
export function callTool(
  port: number,
  tool: string,
  args: Record<string, unknown>,
  client?: McpClientInfo,
): McpToolResult {
  const stdout = execFileSync('poetry', ['run', 'python', TOOL_CLIENT_PATH, mcpEndpointUrl(port), tool], {
    cwd: BACKEND_DIR,
    input: JSON.stringify(args),
    timeout: TOOL_CALL_TIMEOUT_MS,
    encoding: 'utf-8',
    env: clientEnv(client),
  })
  return JSON.parse(stdout.trim().split('\n').pop() ?? '') as McpToolResult
}

/** `callTool` without blocking the spec, for a tool that answers only when its work ends (a watched build or change). */
export function callToolAsync(
  port: number,
  tool: string,
  args: Record<string, unknown>,
  client?: McpClientInfo,
): Promise<McpToolResult> {
  const child = spawn('poetry', ['run', 'python', TOOL_CLIENT_PATH, mcpEndpointUrl(port), tool], {
    cwd: BACKEND_DIR,
    env: clientEnv(client),
  })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => {
    stdout += String(chunk)
  })
  child.stderr.on('data', (chunk) => {
    stderr += String(chunk)
  })
  child.stdin.end(JSON.stringify(args))
  return new Promise<McpToolResult>((resolve, reject) => {
    const timer = setTimeout(() => child.kill('SIGKILL'), TOOL_CALL_TIMEOUT_MS)
    child.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      try {
        resolve(JSON.parse(stdout.trim().split('\n').pop() ?? '') as McpToolResult)
      } catch {
        reject(new Error(`MCP client for ${tool} exited ${code}: stdout=${stdout} stderr=${stderr}`))
      }
    })
  })
}

// The one-shot SDK client, kept on the call until it answers or a line arrives on its input; that line
// cancels the call and ends the session, as an assistant that drops mid-call does.
const CANCELABLE_CALL_PROGRAM = [
  'import asyncio, json, sys',
  'from mcp import types',
  'from mcp.client import Client',
  '',
  'async def main():',
  '    loop = asyncio.get_running_loop()',
  '    reader = asyncio.StreamReader()',
  '    await loop.connect_read_pipe(lambda: asyncio.StreamReaderProtocol(reader), sys.stdin)',
  '    args = json.loads(await reader.readline())',
  '    info = types.Implementation(name="wave-e2e-tool-client", version="1.0.0")',
  '    async with Client(sys.argv[1], client_info=info) as client:',
  '        call = asyncio.ensure_future(client.call_tool(sys.argv[2], args))',
  '        stop = asyncio.ensure_future(reader.readline())',
  '        await asyncio.wait({call, stop}, return_when=asyncio.FIRST_COMPLETED)',
  '        stop.cancel()',
  '        if not call.done():',
  '            call.cancel()',
  '            await asyncio.gather(call, return_exceptions=True)',
  '            print(json.dumps({"canceled": True}), flush=True)',
  '            return',
  '        result = call.result()',
  '    text = result.content[0].text if result.content else ""',
  '    try:',
  '        payload = json.loads(text)',
  '    except ValueError:',
  '        payload = {"text": text}',
  '    print(json.dumps({"isError": bool(result.is_error), "payload": payload}), flush=True)',
  '',
  'asyncio.run(main())',
].join('\n')

export interface CancelableToolCall {
  /** The tool's envelope, or null once `cancel` ended the call before it answered. */
  result: Promise<McpToolResult | null>
  /** Cancel the call and end the client's session, the way an assistant that drops goes. */
  cancel: () => void
}

/** Start one MCP tool call on the endpoint at `port` that the spec can cancel before it answers. */
export function startCancelableCall(port: number, tool: string, args: Record<string, unknown>): CancelableToolCall {
  const child = spawn('poetry', ['run', 'python', '-c', CANCELABLE_CALL_PROGRAM, mcpEndpointUrl(port), tool], {
    cwd: BACKEND_DIR,
  })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => {
    stdout += String(chunk)
  })
  child.stderr.on('data', (chunk) => {
    stderr += String(chunk)
  })
  // A client that already exited has no input left to end.
  child.stdin.on('error', () => undefined)
  child.stdin.write(`${JSON.stringify(args)}\n`)
  const result = new Promise<McpToolResult | null>((resolve, reject) => {
    const timer = setTimeout(() => child.kill('SIGKILL'), TOOL_CALL_TIMEOUT_MS)
    child.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      try {
        const last = JSON.parse(stdout.trim().split('\n').pop() ?? '') as McpToolResult | { canceled: true }
        resolve('canceled' in last ? null : last)
      } catch {
        reject(new Error(`MCP client for ${tool} exited ${code}: stdout=${stdout} stderr=${stderr}`))
      }
    })
  })
  return { result, cancel: () => child.stdin.end('cancel\n') }
}

// One SDK client whose calls all belong to one session: each input line is a call, answered on a line of its own.
const TOOL_SESSION_PROGRAM = [
  'import asyncio, json, sys',
  'from mcp import types',
  'from mcp.client import Client',
  '',
  'async def main():',
  '    loop = asyncio.get_running_loop()',
  '    reader = asyncio.StreamReader(limit=2**24)',
  '    await loop.connect_read_pipe(lambda: asyncio.StreamReaderProtocol(reader), sys.stdin)',
  '    info = types.Implementation(name=sys.argv[2], title=sys.argv[3] or None, version="1.0.0")',
  '    async with Client(sys.argv[1], client_info=info) as client:',
  '        async def answer(call):',
  '            try:',
  '                result = await client.call_tool(call["tool"], call["args"])',
  '                text = result.content[0].text if result.content else ""',
  '                is_error = bool(result.is_error)',
  '            except Exception as error:',
  '                text, is_error = str(error), True',
  '            try:',
  '                payload = json.loads(text)',
  '            except ValueError:',
  '                payload = {"text": text}',
  '            print(json.dumps({"id": call["id"], "isError": is_error, "payload": payload}), flush=True)',
  '        pending = set()',
  '        while line := await reader.readline():',
  '            pending.add(asyncio.ensure_future(answer(json.loads(line))))',
  '        await asyncio.gather(*pending)',
  '',
  'asyncio.run(main())',
].join('\n')

export interface ToolSession {
  /** Call a tool; calls may overlap, as an assistant that works on two things does. */
  call(tool: string, args: Record<string, unknown>): Promise<McpToolResult>
  /** Wait for the open calls and end the session. */
  close(): Promise<void>
}

/** One assistant whose tool calls all come from the same MCP session, on the endpoint at `port`. */
export function openToolSession(port: number, client: McpClientInfo): ToolSession {
  const child = spawn(
    'poetry',
    ['run', 'python', '-c', TOOL_SESSION_PROGRAM, mcpEndpointUrl(port), client.name, client.title ?? ''],
    { cwd: BACKEND_DIR },
  )
  const waiting = new Map<number, { resolve: (result: McpToolResult) => void; reject: (error: Error) => void }>()
  let next = 0
  let buffered = ''
  let stderr = ''
  let running = true
  child.stdout.on('data', (chunk) => {
    buffered += String(chunk)
    const lines = buffered.split('\n')
    buffered = lines.pop() ?? ''
    for (const line of lines) {
      const { id, ...result } = JSON.parse(line) as McpToolResult & { id: number }
      waiting.get(id)?.resolve(result)
      waiting.delete(id)
    }
  })
  child.stderr.on('data', (chunk) => {
    stderr += String(chunk)
  })
  // A client that already exited has no input left to end.
  child.stdin.on('error', () => undefined)
  const exited = new Promise<void>((resolve) => {
    const ended = (): void => {
      running = false
      for (const call of waiting.values()) call.reject(new Error(`the MCP session ended: ${stderr}`))
      waiting.clear()
      resolve()
    }
    child.once('close', ended)
    child.once('error', ended)
  })
  return {
    call: (tool, args) =>
      new Promise<McpToolResult>((resolve, reject) => {
        const id = (next += 1)
        waiting.set(id, { resolve, reject })
        child.stdin.write(`${JSON.stringify({ id, tool, args })}\n`)
      }),
    close: async () => {
      if (!running) return
      const timer = setTimeout(() => child.kill('SIGKILL'), TOOL_CALL_TIMEOUT_MS)
      child.stdin.end()
      await exited
      clearTimeout(timer)
    },
  }
}

// The SDK client for answers of several content items, printing every text item: a listing sends one per row.
const CALL_ITEMS_PROGRAM = [
  'import asyncio, json, sys',
  'from mcp import types',
  'from mcp.client import Client',
  '',
  'async def main():',
  '    raw = sys.stdin.read().strip()',
  '    info = types.Implementation(name=sys.argv[3], version="1.0.0")',
  '    async with Client(sys.argv[1], client_info=info) as client:',
  '        result = await client.call_tool(sys.argv[2], json.loads(raw) if raw else {})',
  '        texts = [item.text for item in result.content if getattr(item, "type", "") == "text"]',
  '        print(json.dumps({"isError": bool(result.is_error), "texts": texts}))',
  '',
  'asyncio.run(main())',
].join('\n')

export interface McpTextItems {
  isError: boolean
  /** Every text item of the answer, in order; a listing sends one per row and none for no match. */
  texts: string[]
}

/** Call one MCP tool on the endpoint at `port` and keep every text item it answers. */
export function callToolItems(
  port: number,
  tool: string,
  args: Record<string, unknown> = {},
  clientName = 'wave-e2e-tool-client',
): McpTextItems {
  const stdout = execFileSync(
    'poetry',
    ['run', 'python', '-c', CALL_ITEMS_PROGRAM, mcpEndpointUrl(port), tool, clientName],
    { cwd: BACKEND_DIR, input: JSON.stringify(args), timeout: 90_000, encoding: 'utf-8' },
  )
  return JSON.parse(stdout.trim().split('\n').pop() ?? '') as McpTextItems
}

// The SDK client the one-shot calls use, printing each listed tool's description by name.
const LIST_TOOLS_PROGRAM = [
  'import asyncio, json, sys',
  'from mcp import types',
  'from mcp.client import Client',
  '',
  'async def main():',
  '    info = types.Implementation(name="wave-e2e-tool-client", version="1.0.0")',
  '    async with Client(sys.argv[1], client_info=info) as client:',
  '        result = await client.list_tools()',
  '        print(json.dumps({tool.name: tool.description for tool in result.tools}))',
  '',
  'asyncio.run(main())',
].join('\n')

/** The description of every tool the endpoint at `port` lists, by tool name. */
export function listToolDescriptions(port: number): Record<string, string> {
  const stdout = execFileSync('poetry', ['run', 'python', '-c', LIST_TOOLS_PROGRAM, mcpEndpointUrl(port)], {
    cwd: BACKEND_DIR,
    timeout: 90_000,
    encoding: 'utf-8',
  })
  return JSON.parse(stdout.trim().split('\n').pop() ?? '') as Record<string, string>
}

// The YAML reader the backend reads recipes with, printing the document as JSON.
const READ_YAML_PROGRAM =
  'import json, sys, yaml; print(json.dumps(yaml.safe_load(sys.stdin.read()), default=str))'

/** A recipe text, such as a `get_test_recipe` readback, as data. */
export function recipeData(text: string): Record<string, any> {
  const stdout = execFileSync('poetry', ['run', 'python', '-c', READ_YAML_PROGRAM], {
    cwd: BACKEND_DIR,
    input: text,
    timeout: 60_000,
    encoding: 'utf-8',
  })
  return JSON.parse(stdout.trim().split('\n').pop() ?? '') as Record<string, any>
}

// ============================================================================
// Held client session
// ============================================================================

const CLIENT_CONNECT_TIMEOUT_MS = 60_000
const CLIENT_EXIT_GRACE_MS = 10_000

// The SDK client the one-shot E2E clients use, kept connected until its input ends.
const HELD_CLIENT_PROGRAM = [
  'import asyncio, sys',
  'from mcp import types',
  'from mcp.client import Client',
  '',
  'async def main():',
  '    title = sys.argv[3] if len(sys.argv) > 3 else None',
  '    info = types.Implementation(name=sys.argv[2], title=title, version="1.0.0")',
  '    async with Client(sys.argv[1], client_info=info) as client:',
  '        await client.list_tools()',
  '        print("connected", flush=True)',
  '        await asyncio.get_running_loop().run_in_executor(None, sys.stdin.read)',
  '',
  'asyncio.run(main())',
].join('\n')

export interface McpClientSession {
  /** The session id the endpoint gave this client. */
  sessionId: string
  /** Ends the client process. */
  close(): Promise<void>
}

/** Connect one MCP client named `clientName` (titled `title` when given) to `url`, open until `close()`. */
export async function connectMcpClient(
  page: Page,
  url: string,
  clientName: string,
  title?: string,
): Promise<McpClientSession> {
  const titleArg = title ? [title] : []
  const child = spawn('poetry', ['run', 'python', '-c', HELD_CLIENT_PROGRAM, url, clientName, ...titleArg], {
    cwd: BACKEND_DIR,
  })
  // GET /mcp/status names a session by the client's title when it sends one, else by its name.
  const shownName = title ?? clientName
  let output = ''
  let running = true
  const exited = new Promise<void>((resolve) => {
    const ended = (): void => {
      running = false
      resolve()
    }
    child.once('close', ended)
    child.once('error', ended)
  })
  // A client that already exited has no input left to end.
  child.stdin.on('error', () => undefined)

  const close = async (): Promise<void> => {
    if (!running) return
    const timer = setTimeout(() => child.kill('SIGKILL'), CLIENT_EXIT_GRACE_MS)
    child.stdin.end()
    await exited
    clearTimeout(timer)
  }

  const connected = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`MCP client did not connect to ${url}: ${output}`)),
      CLIENT_CONNECT_TIMEOUT_MS,
    )
    const settle = (action: () => void): void => {
      clearTimeout(timer)
      action()
    }
    child.stdout.on('data', (chunk) => {
      output += String(chunk)
      if (output.includes('connected')) settle(resolve)
    })
    child.stderr.on('data', (chunk) => {
      output += String(chunk)
    })
    child.once('error', (error) => settle(() => reject(error)))
    child.once('close', (code) =>
      settle(() => reject(new Error(`MCP client exited with code ${code}: ${output}`))),
    )
  })

  let sessionId = ''
  try {
    await connected
    await expect
      .poll(
        async () => {
          const status = await (await page.request.get(`${BACKEND_URL}/mcp/status`)).json()
          const sessions = (status?.sessions ?? []) as { session_id: string; client: string }[]
          sessionId = sessions.find((session) => session.client === shownName)?.session_id ?? ''
          return sessionId
        },
        { timeout: 15_000, message: `expected a session of ${shownName} in GET /mcp/status` },
      )
      .not.toBe('')
  } catch (error) {
    await close()
    throw error
  }
  return { sessionId, close }
}
