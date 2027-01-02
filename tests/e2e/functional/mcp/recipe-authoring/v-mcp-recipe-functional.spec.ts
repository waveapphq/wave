/** V-MCP-RECIPE-FUNCTIONAL: one-shot recipe authoring through the live MCP endpoint (REQ-5.2.7.3, REQ-5.2.7.4, REQ-5.2.7.5, REQ-5.2.7.9). */

import { randomUUID } from 'node:crypto'
import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, BACKEND_PORT, ensureEnvironment } from '../../../helpers/config'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { runTexts, recordRuns } from '../../../helpers/log-reader'
import { getActiveSessionId, getSessionVariables } from '../../../helpers/fixture-import'
import { callTool, enableMcpUntilRestart, resetMcpSettings } from '../../../helpers/mcp'
import { selectEnvironment } from '../../../helpers/workbench'
import { findingsOf, freeSlot, storedTestDoc, storedTestsNamed, uniqueName } from './recipe-tool-helpers'

test.beforeEach(async ({ page }) => {
  await recordRuns(page)
})

// The MCP listener port sits 765 above the shard backend port.
const MCP_PORT = Number(BACKEND_PORT) + 765

const BASE_NAME = 'Recipe E2E Branch Loop Assert'

// Deterministic node-N ids (pre-order) for the compiled recipe.yaml.
const EXECUTED_NODES = [
  'node-1', // if
  'node-2', // log rcp-branch-healthy (then)
  'node-4', // log rcp-after-if-rejoin (if rejoin target)
  'node-5', // three-branch if/elif/else
  'node-7', // log rcp-elif-200 (elif branch)
  'node-9', // for (3-way rejoin target)
  'node-10', // log rcp-loop-tick
  'node-11', // while retry_loop
  'node-12', // set retries
  'node-13', // inner if
  'node-14', // break (fires on iteration 2)
  'node-15', // parallel
  'node-16', // log rcp-par-fast
  'node-17', // log rcp-par-slow
  'node-18', // assert (parallel then egress)
  'node-19', // log rcp-assert-pass
  'node-22', // log rcp-final-downstream (assert continuation)
]
const SKIPPED_NODES = [
  'node-3', // log rcp-branch-down (else)
  'node-6', // log rcp-if-404 (then branch)
  'node-8', // log rcp-else-fallback (else branch)
  'node-20', // log rcp-assert-fail (on_fail)
  'node-21', // halt (on_fail)
]
const NODE_COUNT = 22
const EDGE_COUNT = 25

interface McpToolResult {
  isError: boolean
  payload: Record<string, any>
}

function callMcpTool(tool: string, recipe: string): McpToolResult {
  const backendDir = path.resolve(__dirname, '../../../../../backend')
  const clientPath = path.resolve(__dirname, 'mcp_recipe_client.py')
  const stdout = execFileSync(
    'poetry',
    ['run', 'python', clientPath, `http://127.0.0.1:${MCP_PORT}/mcp`, tool],
    { cwd: backendDir, input: recipe, timeout: 90_000, encoding: 'utf-8' },
  )
  const lastLine = stdout.trim().split('\n').pop() ?? ''
  return JSON.parse(lastLine) as McpToolResult
}

const GOOD_PARTS = [
  { kind: 'text', name: 'note', value: 'ok' },
  { kind: 'file', name: 'report', source: 'artifact://reports/run-42.pdf' },
]
// One bad part per kind of mistake, with a good one among them; parts count from 0.
const BAD_PARTS = [
  { kind: 'text', name: '', value: 'x' },
  { kind: 'text', name: 'note', value: 'ok' },
  { kind: 'file', name: 'report', source: '' },
  { kind: 'binary', name: 'blob', value: 'z' },
]
const NAMELESS_PARTS = [{ kind: 'text', value: 'y' }]
const PART_FIX = 'Write each part as {kind: text, name, value} or {kind: file, name, source}'

/** A recipe whose two HTTP Blocks, at flow[1] and flow[2], send these multipart parts. */
function multipartRecipe(name: string, first: unknown[], second: unknown[]): string {
  const upload = (label: string, parts: unknown[]) => ({
    block: 'http-client',
    label,
    settings: { url: 'https://upload.example.test/reports', method: 'POST', body_mode: 'multipart', parts },
  })
  return JSON.stringify(
    {
      test: { name, description: 'Multipart parts check' },
      flow: [
        { block: 'log', settings: { message: 'before-upload' } },
        upload('Upload report', first),
        upload('Upload note', second),
      ],
    },
    null,
    2,
  )
}

const partFinding = (step: string, problem: string) => ({
  step,
  code: 'INVALID_MULTIPART_PART',
  severity: 'error',
  problem,
  fix: PART_FIX,
})

const BAD_PART_FINDINGS = [
  partFinding('flow[1].settings.parts[0]', 'Part #0: text parts need "name" and "value"'),
  partFinding('flow[1].settings.parts[2]', 'Part #2: file parts need "name" and "source"'),
  partFinding('flow[1].settings.parts[3]', 'Part #3: kind must be "text" or "file"'),
  partFinding('flow[2].settings.parts[0]', 'Part #0: text parts need "name" and "value"'),
]

async function dumpRunDiagnostics(page: Page): Promise<string> {
  const statuses = await page.evaluate(() =>
    Array.from(document.querySelectorAll('[data-testid^="workflow-node-"]')).map(
      (el) =>
        `${el.getAttribute('data-testid')}: ${el.getAttribute('data-execution-status')}`,
    ),
  )
  const logs = await runTexts(page)
  return `Node statuses:\n${statuses.join('\n')}\nLogs:\n${logs.join('\n')}`
}

test.describe('V-MCP-RECIPE-FUNCTIONAL: recipe-authored test via MCP', () => {
  test.beforeEach(async ({ page }) => {
    await resetMcpSettings(page)
  })

  test.afterEach(async ({ page }) => {
    // The spec must leave the listener disabled even if an assertion failed.
    await resetMcpSettings(page)
  })

  test('create via MCP tools, verify canvas, run via UI, assert behavior', async ({
    page,
  }) => {
    const uniqueName = `${BASE_NAME} ${Date.now()}-${randomUUID().slice(0, 6)}`
    const recipe = fs
      .readFileSync(path.resolve(__dirname, 'recipe.yaml'), 'utf-8')
      .replace(BASE_NAME, uniqueName)

    let testId = ''

    await test.step('Enable the MCP listener until-restart via REST', async () => {
      const url = await enableMcpUntilRestart(page, MCP_PORT)
      expect(url).toBe(`http://127.0.0.1:${MCP_PORT}/mcp`)
    })

    await test.step('validate_recipe dry-run is clean and persists nothing', async () => {
      const result = callMcpTool('validate_recipe', recipe)
      expect(result.isError).toBe(false)
      expect(
        result.payload.valid,
        `validate_recipe findings: ${JSON.stringify(result.payload.findings)}`,
      ).toBe(true)
      expect(result.payload.test_name).toBe(uniqueName)
      expect(result.payload.findings).toEqual([])

      const list = await page.request.get(
        `${BACKEND_URL}/tests?search=${encodeURIComponent(uniqueName)}`,
      )
      const listBody = await list.json()
      expect(listBody.data ?? []).toHaveLength(0)
    })

    await test.step('create_test_from_recipe persists through the strict pipeline', async () => {
      const result = callMcpTool('create_test_from_recipe', recipe)
      expect(result.isError).toBe(false)
      expect(
        result.payload.created,
        `create findings: ${JSON.stringify(result.payload.findings)}`,
      ).toBe(true)
      expect(result.payload.name).toBe(uniqueName)
      expect(result.payload.version).toBe('1.0.0')
      expect(result.payload.warnings).toEqual([])
      testId = result.payload.test_id
      expect(testId).toBeTruthy()
    })

    await test.step('persisted artifact passes platform validation', async () => {
      const validateResp = await page.request.post(`${BACKEND_URL}/tests/${testId}/validate`)
      const validateBody = await validateResp.json().catch(() => null)
      expect(validateResp.ok()).toBeTruthy()
      const errors =
        validateBody?.data?.errors ??
        validateBody?.error?.details?.[0]?.errors ??
        validateBody?.errors ??
        []
      expect(errors, `validation errors: ${JSON.stringify(errors)}`).toHaveLength(0)
    })

    await test.step('rejoin edges survived persistence (_fix_multi_edges guard)', async () => {
      const resp = await page.request.get(`${BACKEND_URL}/tests/${testId}`)
      const body = await resp.json()
      expect(resp.ok()).toBeTruthy()
      const workflow = body.data.workflow as {
        nodes: Array<{ id: string }>
        edges: Array<{ source: string; target: string; targetHandle?: string | null }>
      }
      expect(workflow.nodes).toHaveLength(NODE_COUNT)
      expect(workflow.edges).toHaveLength(EDGE_COUNT)

      const incoming = (target: string) =>
        workflow.edges
          .filter((e) => e.target === target)
          .map((e) => `${e.source}:${e.targetHandle ?? 'null'}`)
          .sort()
      // if/else tails -> rcp-after-if-rejoin log
      expect(incoming('node-4')).toEqual(['node-2:null', 'node-3:ingress_1'])
      // if/elif/else three branch tails -> for loop
      expect(incoming('node-9')).toEqual(['node-6:null', 'node-7:ingress_1', 'node-8:ingress_2'])
      // parallel leaves through its `then` egress; the branches dead-end
      expect(incoming('node-18')).toEqual(['node-15:null'])

      const variables = body.data.variables as Record<string, { type: string; value: unknown }>
      expect(variables.health).toMatchObject({ type: 'integer', value: 200 })
      expect(variables.retries).toMatchObject({ type: 'integer', value: 0 })
    })

    await test.step('disable the MCP listener before the UI phase', async () => {
      await resetMcpSettings(page)
      const status = await (await page.request.get(`${BACKEND_URL}/mcp/status`)).json()
      expect(status.running).toBe(false)
      expect(status.urls).toEqual([])
    })

    await test.step('open in the workbench', async () => {
      await page.request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => {})
      await ensureEnvironment(page.request)
      await page.goto(`/workbench?editTest=${testId}`)
      await page.evaluate(() => localStorage.clear())
      await page.goto(`/workbench?editTest=${testId}`)
      await waitForCanvasLoad(page)
    })

    await test.step('canvas sanity: all nodes and edges render, no overlaps', async () => {
      await expect(page.locator('[data-testid="start-node"]')).toBeVisible()
      for (const id of [...EXECUTED_NODES, ...SKIPPED_NODES]) {
        await expect(page.locator(`[data-testid="workflow-node-${id}"]`)).toBeAttached()
      }
      await expect(page.locator('[data-testid^="workflow-node-node-"]')).toHaveCount(NODE_COUNT)
      // Guards against branch edges that exist in data but are not drawn (missing handles).
      await expect(page.locator('.react-flow__edge')).toHaveCount(EDGE_COUNT)

      const boxes: Array<{ id: string; x: number; y: number; w: number; h: number }> = []
      for (const id of [...EXECUTED_NODES, ...SKIPPED_NODES]) {
        const box = await page.locator(`[data-testid="workflow-node-${id}"]`).boundingBox()
        expect(box, `no bounding box for ${id}`).not.toBeNull()
        boxes.push({ id, x: box!.x, y: box!.y, w: box!.width, h: box!.height })
      }
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i]
          const b = boxes[j]
          const overlaps =
            a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
          expect(overlaps, `${a.id} overlaps ${b.id}`).toBe(false)
        }
      }
    })

    await test.step('run via the UI to a passed outcome', async () => {
      await selectEnvironment(page)
      await page.locator('[data-testid="run-button"]').click()
      const status = page.locator('[data-testid="workflow-status"]')
      await expect(status).not.toHaveAttribute('data-status', 'idle', { timeout: 10_000 })
      await expect(status).not.toHaveAttribute('data-status', 'running', { timeout: 60_000 })
      const finalStatus = await status.getAttribute('data-status')
      expect(
        finalStatus,
        `expected passed, got ${finalStatus}.\n${await dumpRunDiagnostics(page)}`,
      ).toBe('passed')
    })

    await test.step('execution behavior: branch/loop/rejoin log evidence', async () => {
      const logs = await runTexts(page)
      const all = logs.join('\n')
      const count = (marker: string) => logs.filter((t) => t.includes(marker)).length
      const expectCount = (marker: string, n: number) =>
        expect(count(marker), `expected "${marker}" x${n} in logs.\n${all}`).toBe(n)

      expectCount('rcp-branch-healthy', 1)
      expectCount('rcp-after-if-rejoin', 1) // if rejoin target executed
      expectCount('rcp-elif-200', 1)
      expectCount('rcp-loop-tick', 3) // for count: 3
      expectCount('rcp-par-fast', 1)
      expectCount('rcp-par-slow', 1)
      expectCount('rcp-assert-pass', 1)
      expectCount('rcp-final-downstream', 1) // assert continuation executed

      expectCount('rcp-branch-down', 0)
      expectCount('rcp-if-404', 0)
      expectCount('rcp-else-fallback', 0)
      expectCount('rcp-assert-fail', 0)
    })

    await test.step('execution behavior: node statuses and while-loop variable', async () => {
      for (const id of EXECUTED_NODES) {
        await expect(
          page.locator(`[data-testid="workflow-node-${id}"]`),
          `expected ${id} to have executed`,
        ).toHaveAttribute('data-execution-status', 'success')
      }
      for (const id of SKIPPED_NODES) {
        const nodeStatus = await page
          .locator(`[data-testid="workflow-node-${id}"]`)
          .getAttribute('data-execution-status')
        expect(nodeStatus, `expected ${id} to be untaken, got ${nodeStatus}`).not.toBe('success')
      }

      const sessionId = await getActiveSessionId(page)
      const variables = await getSessionVariables(page, sessionId)
      expect(variables.retries?.value, 'while ran 2 iterations then broke').toBe(2)
      expect(variables.health?.value).toBe(200)
    })
  })

  test('validate, create, amend and Test save refuse a bad multipart part, one finding per part', async ({
    page,
    request,
  }) => {
    const name = uniqueName('Recipe Multipart Parts')
    const good = multipartRecipe(name, GOOD_PARTS, GOOD_PARTS)
    const bad = multipartRecipe(name, BAD_PARTS, NAMELESS_PARTS)
    const createdIds: string[] = []
    await enableMcpUntilRestart(page, MCP_PORT)

    try {
      await test.step('a recipe with good parts validates clean', () => {
        const result = callTool(MCP_PORT, 'validate_recipe', { recipe: good })
        expect(result.payload.valid, JSON.stringify(result.payload)).toBe(true)
        expect(result.payload.findings).toEqual([])
      })

      await test.step('validate_recipe gives one INVALID_MULTIPART_PART error per bad part', () => {
        const result = callTool(MCP_PORT, 'validate_recipe', { recipe: bad })
        expect(findingsOf(result.payload, 'INVALID_MULTIPART_PART')).toEqual(BAD_PART_FINDINGS)
        expect(result.payload.valid).toBe(false)
      })

      await test.step('create_test_from_recipe refuses with the same findings and stores nothing', async () => {
        const result = callTool(MCP_PORT, 'create_test_from_recipe', { recipe: bad })
        expect(result.payload.created, JSON.stringify(result.payload)).toBe(false)
        expect(findingsOf(result.payload, 'INVALID_MULTIPART_PART')).toEqual(BAD_PART_FINDINGS)
        expect(await storedTestsNamed(request, name)).toEqual([])
      })

      const testId = await test.step('a Test made from the good recipe stores its parts', async () => {
        const result = callTool(MCP_PORT, 'create_test_from_recipe', { recipe: good })
        expect(result.payload.created, JSON.stringify(result.payload)).toBe(true)
        createdIds.push(String(result.payload.test_id))
        return String(result.payload.test_id)
      })
      const storedParts = async (): Promise<unknown[]> =>
        ((await storedTestDoc(request, testId)).workflow.nodes as Array<Record<string, any>>)
          .filter((node) => node.data?.elementType === 'http-client')
          .map((node) => node.data.config.values.parts)
      expect(await storedParts()).toEqual([GOOD_PARTS, GOOD_PARTS])

      await test.step('amend_test_from_recipe refuses with the same findings and leaves the Test as it was', async () => {
        await freeSlot(page, request)
        const result = callTool(MCP_PORT, 'amend_test_from_recipe', { test_ref: testId, recipe: bad })
        expect(result.payload.amended, JSON.stringify(result.payload)).toBe(false)
        expect(findingsOf(result.payload, 'INVALID_MULTIPART_PART')).toEqual(BAD_PART_FINDINGS)
        expect(await storedParts()).toEqual([GOOD_PARTS, GOOD_PARTS])
      })

      await test.step('a Test save with a nameless part is refused and leaves the Test as it was', async () => {
        const workflow = (await storedTestDoc(request, testId)).workflow as Record<string, any>
        const nodes = (workflow.nodes as Array<Record<string, any>>).map((node) =>
          node.data?.elementType === 'http-client'
            ? { ...node, data: { ...node.data, config: { ...node.data.config, values: { ...node.data.config.values, parts: NAMELESS_PARTS } } } }
            : node,
        )
        const put = await request.put(`${BACKEND_URL}/tests/${testId}`, { data: { workflow: { ...workflow, nodes } } })
        expect(put.ok(), `PUT /tests/${testId} must be refused: ${put.status()} ${await put.text()}`).toBe(false)
        expect(await storedParts()).toEqual([GOOD_PARTS, GOOD_PARTS])
      })
    } finally {
      for (const id of createdIds) await request.delete(`${BACKEND_URL}/tests/${id}`).catch(() => undefined)
    }
  })
})
