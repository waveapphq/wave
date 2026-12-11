/** Non-PEM TLS files for the TLS file specs: DER copies of the stack's PEM material in a Test's own Test Data. */

import fs from 'fs'
import path from 'path'
import { isUtf8 } from 'node:buffer'
import { expect, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, STORAGE_BASE_PATH } from '../../../helpers/config'
import { uploadTestData } from '../../../helpers/testdata'

/** The refusal of a TLS file row whose file is not PEM text (REQ-4.5.16). */
export function notPemMessage(label: string, file: string): string {
  return `${label} is not PEM text: ${file}`
}

/** The DER bytes of one PEM block: what a certificate or key exported in binary form holds. */
export function derOf(pem: string): Buffer {
  const body = pem
    .split('\n')
    .filter((line) => line.trim() !== '' && !line.startsWith('-----'))
    .join('')
  const der = Buffer.from(body, 'base64')
  expect(der.length, 'the PEM block holds a body').toBeGreaterThan(0)
  expect(isUtf8(der), 'a DER file is binary, not text').toBe(false)
  return der
}

/** Where the WAVE server keeps one file of a Test's own Test Data. */
export function testDataFile(testId: string, name: string): string {
  return path.join(STORAGE_BASE_PATH, 'testdata', testId, name)
}

/** Upload each file to the Test's Test Data root and answer the absolute path the WAVE server reads it at. */
export async function placeFiles(
  request: APIRequestContext,
  testId: string,
  files: Record<string, Buffer>,
): Promise<Record<string, string>> {
  const placed: Record<string, string> = {}
  for (const [name, body] of Object.entries(files)) {
    await uploadTestData(request, testId, '', name, body)
    const file = testDataFile(testId, name)
    expect(fs.readFileSync(file).equals(body), `${file} holds the uploaded bytes`).toBe(true)
    placed[name] = file
  }
  return placed
}

/** Save a whole workflow over the Test's stored one; the save must accept it with no repairs. */
export async function putWorkflow(
  request: APIRequestContext,
  testId: string,
  workflow: Record<string, unknown>,
): Promise<void> {
  const response = await request.put(`${BACKEND_URL}/tests/${testId}`, { data: { workflow } })
  const body = await response.json().catch(() => null)
  expect(response.ok(), `PUT /tests/${testId} answered ${response.status()}: ${JSON.stringify(body)}`).toBe(true)
  expect(body?.data?.repairs ?? [], `the save repaired nothing: ${JSON.stringify(body)}`).toEqual([])
}
