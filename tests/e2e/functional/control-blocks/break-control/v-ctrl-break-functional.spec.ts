/** V-CTRL-BREAK-FUNCTIONAL: thirteen Break scenarios in one Test, run and read through the API and WebSocket (REQ-3.5.1.2). */

import { test, expect } from '../../../helpers/playwright-fixtures'
import { formatEntries } from '../../../helpers/log-reader'
import { closeApiSockets, finishApiRun, startApiRun } from '../../../helpers/api-run'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import fs from 'fs'
import path from 'path'

/** The Log line the run writes last. */
const BOOKEND = 'after-all-break-tests'

function loadFixture(): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture.json'), 'utf-8'))
}

test.describe('Break Control E2E Execution', () => {
  test.afterEach(() => {
    closeApiSockets()
  })

  test('Thirteen break scenarios covering single-loop, nested, controls, and combined', async ({ page }) => {
    await ensureEnvironment(page.request)
    const createResp = await page.request.post(`${BACKEND_URL}/tests`, { data: loadFixture() })
    const createBody = await createResp.json().catch(() => null)
    expect(createResp.ok(), `POST /tests failed: ${createResp.status()} - ${JSON.stringify(createBody)}`).toBeTruthy()
    const testId = createBody.data?.id || createBody.id

    const valResp = await page.request.post(`${BACKEND_URL}/tests/${testId}/validate`)
    const valBody = await valResp.json()
    expect(valResp.ok(), `Validation failed: ${JSON.stringify(valBody)}`).toBeTruthy()
    expect(valBody.data?.errors ?? [], `Validation errors: ${JSON.stringify(valBody)}`).toEqual([])

    const run = await startApiRun(page, 'break', testId)
    const { verdict, entries } = await finishApiRun('break', run, { timeoutMs: 60_000, bookend: BOOKEND, nodeIds: [] })
    const logs = entries.map((entry) => entry.message)
    const all = formatEntries(entries)

    expect(verdict, `Expected 'passed', got '${verdict}'.\n${all}`).toBe('passed')

    // Assertion helpers
    const assertPresent = (marker: string) =>
      expect(logs.some((t) => t.includes(marker)), `Expected "${marker}" in logs.\n${all}`).toBeTruthy()

    const assertAbsent = (marker: string) =>
      expect(logs.some((t) => t.includes(marker)), `"${marker}" should NOT be in logs.\n${all}`).toBeFalsy()

    // --- S1: For(count=3), break fires on first iteration ---
    await test.step('S1: For(count=3) + break on first iteration', () => {
      assertPresent('before-break-tests')
      assertPresent('brk-s1-0')
      assertAbsent('brk-s1-1')
      assertAbsent('brk-s1-after-never')
      assertPresent('brk-s1-then-0')
    })

    // --- S2: ForEach(["a","b","c"]), break after first item ---
    await test.step('S2: ForEach(3 items) + break after first item', () => {
      assertPresent('brk-s2-0')
      assertAbsent('brk-s2-1')
      assertPresent('brk-s2-then')
    })

    // --- S3: While(True) + break exits immediately ---
    await test.step('S3: While(True) + break exits immediately', () => {
      assertPresent('brk-s3-body')
      assertPresent('brk-s3-then')
    })

    // --- S4: Break as first body node - zero work ---
    await test.step('S4: Break as first body node - zero work', () => {
      assertAbsent('brk-s4-never')
      assertPresent('brk-s4-then')
    })

    // --- S5: Nested For>ForEach, break targets INNER ---
    await test.step('S5: Nested For>ForEach, break targets inner', () => {
      assertPresent('brk-s5-inner-0')
      assertAbsent('brk-s5-inner-1')
      assertPresent('brk-s5-inner-then')
      assertPresent('brk-s5-outer-done')
    })

    // --- S6: Nested For>ForEach, break targets OUTER ---
    await test.step('S6: Nested For>ForEach, break targets outer', () => {
      assertPresent('brk-s6-inner-0')
      assertAbsent('brk-s6-inner-then-never')
      assertPresent('brk-s6-outer-done')
    })

    // --- S7: 3-level For>ForEach>While, break targets MIDDLE ---
    await test.step('S7: 3-level, break targets middle (fe-s7)', () => {
      assertPresent('brk-s7-deep')
      assertAbsent('brk-s7-while-never')
      assertPresent('brk-s7-fe-then')
      assertPresent('brk-s7-outer-done')
    })

    // --- S8: 3-level, break targets OUTERMOST ---
    await test.step('S8: 3-level, break targets outermost (for-s8)', () => {
      assertPresent('brk-s8-deep')
      assertAbsent('brk-s8-while-never')
      assertAbsent('brk-s8-fe-never')
      assertPresent('brk-s8-outer-done')
    })

    // --- S9: Break inside try-catch ---
    await test.step('S9: Break inside try-catch in loop', () => {
      assertPresent('brk-s9-try')
      assertAbsent('brk-s9-catch-never')
      assertPresent('brk-s9-for-then')
    })

    // --- S10: Break inside if-else TRUE branch ---
    await test.step('S10: Break inside if-else true branch', () => {
      assertPresent('brk-s10-true')
      assertAbsent('brk-s10-else-never')
      assertPresent('brk-s10-for-then')
    })

    // --- S11: Break inside if-else ELSE branch ---
    await test.step('S11: Break inside if-else else branch', () => {
      assertAbsent('brk-s11-if-never')
      assertPresent('brk-s11-else')
      assertPresent('brk-s11-for-then')
    })

    // --- S12: Combined: Continue first, then Break ---
    await test.step('S12: Combined - Continue then Break in same chain', () => {
      assertPresent('comb-s12-0')
      assertPresent('comb-s12-1')
      assertPresent('comb-s12-2')
      assertAbsent('comb-s12-never')
      assertPresent('comb-s12-then')
    })

    // --- S13: Combined: Break first, then Continue ---
    await test.step('S13: Combined - Break then Continue in same chain', () => {
      assertPresent('comb-s13-0')
      assertAbsent('comb-s13-1')
      assertAbsent('comb-s13-never')
      assertPresent('comb-s13-then')
    })

    // --- Final: after all break tests ---
    await test.step('Final: after-all-break-tests marker present', () => {
      assertPresent(BOOKEND)
    })
  })
})
