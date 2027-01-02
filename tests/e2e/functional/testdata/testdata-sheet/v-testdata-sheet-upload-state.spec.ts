/** V-TESTDATA-SHEET-UPLOAD-STATE: the upload state routes the sheet reads answer for the test they name (TDATA-14, TDATA-15, REQ-3.4.3.2, REQ-5.2.4.12). */

import { randomUUID } from 'crypto'
import type { APIResponse } from '@playwright/test'
import { test, expect } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { readTestDataUploads } from '../../../helpers/testdata'
import { createOwnTest, deleteOwnTest, loadFixture } from './helpers'

let ownTestId: string | null = null

test.afterEach(async ({ request }) => {
  await deleteOwnTest(request, ownTestId)
  ownTestId = null
})

async function expectUnknownTest(response: APIResponse, testId: string, route: string): Promise<void> {
  expect(response.status(), `${route} answers 404`).toBe(404)
  const body = await response.json()
  expect(body.error.code, `${route} answers NOT_FOUND`).toBe('NOT_FOUND')
  expect(body.error.message, `${route} names the test`).toBe(`Test not found: ${testId}`)
}

test.describe('Test Data sheet - upload state', () => {
  test('every upload state route answers not found for a test that does not exist', async ({ page, request }) => {
    const own = await createOwnTest(page, loadFixture())
    ownTestId = own.id
    expect(await readTestDataUploads(request, own.id)).toEqual({ uploads: [], interruptions: [] })

    const unknown = randomUUID()
    const base = `${BACKEND_URL}/tests/${unknown}/testdata`
    await expectUnknownTest(await request.get(base), unknown, 'GET testdata')
    await expectUnknownTest(await request.get(`${base}/uploads`), unknown, 'GET uploads')
    await expectUnknownTest(
      await request.post(`${base}/uploads/u1/cancel`, { data: { session: 'e2e-session' } }),
      unknown,
      'POST cancel'
    )
    await expectUnknownTest(await request.post(`${base}/uploads/u1/dismiss`), unknown, 'POST dismiss')
    await expectUnknownTest(
      await request.post(`${base}/uploads/u1/interrupt`, { data: { name: 'huge.bin', reason: 'no room' } }),
      unknown,
      'POST interrupt'
    )
  })
})
