/** The TLS file specs' shared parts: PEM files in a Test's Test Data, the messages, and the Get Tables and Get fields pulls. */

import { expect, type APIRequestContext, type Page } from '../../../helpers/playwright-fixtures'
import {
  BACKEND_URL,
  CA_CERT_PEM,
  TLS_LAB_CLIENT_CERT_PEM,
  TLS_LAB_CLIENT_KEY_PEM,
} from '../../../helpers/config'
import { getNode } from '../../../helpers/element-types'
import { importFixtureTest } from '../../../helpers/fixture-import'
import { openTest, validateTest } from '../../../helpers/fn-seed'
import { readTestDataContent, uploadTestData } from '../../../helpers/testdata'
import { openConfig } from '../../block-settings/file-picker/picker'
import {
  closeConfigSheet,
  closeScriptSheet,
  openScriptSheet,
} from '../../../functional/script-blocks/python-block/editor-helpers'
import { catalogChip, failedChipTooltip, startButton } from '../sql-editor/catalog-chip'

export interface FixtureNode {
  id: string
  data: { label: string; elementType: string; config: { values: Record<string, unknown> } }
}

export interface TlsFixture extends Record<string, unknown> {
  workflow: { nodes: FixtureNode[]; edges: Array<Record<string, unknown>> }
}

export type TlsRow = 'ca_cert' | 'client_cert' | 'client_key'
export type WaveScheme = 'testdata' | 'artifact'

/** The CN of the client certificate, which a server that checked it reports back. */
export const CLIENT_CN = 'wave-e2e-client'
/** What a Test Data reference that names no file says, as for every other file row. */
export const MISSING_MESSAGE = 'testdata file not found: testdata://missing.pem'

/** The Blocks that copy the three files from Test Data to the artifacts, by Name. */
export const COPY_BLOCKS = ['Copy CA', 'Copy client certificate', 'Copy client key'] as const

/** The Blocks that name all three files, with the prefix of their variables. */
export const FILE_CASES: ReadonlyArray<{ name: string; key: string; scheme: WaveScheme }> = [
  { name: 'Test Data files', key: 'td', scheme: 'testdata' },
  { name: 'Artifact files', key: 'art', scheme: 'artifact' },
]

/** The Blocks that name a missing file, with the prefix of their variables and the row. */
export const MISSING_CASES: ReadonlyArray<{ name: string; key: string; row: TlsRow }> = [
  { name: 'Missing CA', key: 'mca', row: 'ca_cert' },
  { name: 'Missing client certificate', key: 'mcert', row: 'client_cert' },
  { name: 'Missing client key', key: 'mkey', row: 'client_key' },
]

/** The Blocks of the Remote Execution body, with the row and the reference each one holds. */
export const REMOTE_CASES: ReadonlyArray<{ name: string; key: string; row: TlsRow; scheme: WaveScheme; file: string }> = [
  { name: 'Remote CA', key: 'rca', row: 'ca_cert', scheme: 'testdata', file: 'ca.pem' },
  { name: 'Remote client certificate', key: 'rcert', row: 'client_cert', scheme: 'artifact', file: 'client.crt' },
  { name: 'Remote client key', key: 'rkey', row: 'client_key', scheme: 'testdata', file: 'client.key' },
]

const PEM_FILES: Readonly<Record<string, string>> = {
  'ca.pem': CA_CERT_PEM,
  'client.crt': TLS_LAB_CLIENT_CERT_PEM,
  'client.key': TLS_LAB_CLIENT_KEY_PEM,
}

/** The refusal of a file only WAVE holds, inside a Remote Execution body. */
export function remoteRefusal(scheme: WaveScheme): string {
  return `${scheme}:// paths are not available on the remote host - use an absolute or relative path on the remote host`
}

export function blockNamed(fixture: TlsFixture, name: string): FixtureNode {
  const found = fixture.workflow.nodes.filter((node) => node.data.label === name)
  expect(found, `the fixture declares one Block named "${name}"`).toHaveLength(1)
  return found[0]
}

/** Each case Block names its files as its case says, before anything is imported. */
export function expectCaseRows(fixture: TlsFixture): void {
  for (const { name, scheme } of FILE_CASES) {
    const values = blockNamed(fixture, name).data.config.values
    expect([values.ca_cert, values.client_cert, values.client_key], `the TLS rows of "${name}"`).toEqual([
      `${scheme}://ca.pem`,
      `${scheme}://client.crt`,
      `${scheme}://client.key`,
    ])
  }
  for (const { name, row } of MISSING_CASES) {
    expect(blockNamed(fixture, name).data.config.values[row], `"${name}" names the missing file`).toBe(
      'testdata://missing.pem',
    )
  }
}

/** The key row is read only beside a certificate, so the remote key Block gets one as PEM text. */
export function withRemoteClientCertificate(fixture: TlsFixture): TlsFixture {
  const copy = JSON.parse(JSON.stringify(fixture)) as TlsFixture
  blockNamed(copy, 'Remote client key').data.config.values.client_cert = TLS_LAB_CLIENT_CERT_PEM
  for (const { name, row, scheme, file } of REMOTE_CASES) {
    expect(blockNamed(copy, name).data.config.values[row], `"${name}" names a file of WAVE`).toBe(`${scheme}://${file}`)
  }
  return copy
}

/** Save the Test, put the three PEM files in its Test Data, validate it for a run and open it on the canvas. */
export async function openWithFiles(page: Page, fixture: TlsFixture, createdTests: string[]): Promise<string> {
  await page.request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
  const testId = await importFixtureTest(page, fixture, { rejectRepairs: true })
  createdTests.push(testId)
  for (const [name, text] of Object.entries(PEM_FILES)) {
    await uploadTestData(page.request, testId, '', name, text)
    expect(await readTestDataContent(page.request, testId, name), `Test Data holds ${name}`).toBe(text)
  }
  const validation = await validateTest(page.request, testId, 'run')
  expect(validation.errors, `zero errors. Got: ${JSON.stringify(validation.errors)}`).toEqual([])
  await openTest(page, testId)
  return testId
}

/** The saved Block still names its CA by the reference the fixture holds. */
export async function expectStoredCa(
  request: APIRequestContext,
  testId: string,
  fixture: TlsFixture,
  name: string,
): Promise<void> {
  const block = blockNamed(fixture, name)
  const stored = await getNode(request, testId, block.id)
  expect(stored.data.config.values.ca_cert, `the saved CA Certificate of "${name}"`).toBe(block.data.config.values.ca_cert)
}

/** Pull from a Block's editor and answer the failure's text, or an empty text when the lists loaded. */
export async function pullFailure(
  page: Page,
  nodeId: string,
  row: 'sql' | 'query',
  words: { idle: string; retry: string },
): Promise<string> {
  const dialog = await openConfig(page, nodeId)
  const sheet = await openScriptSheet(page, dialog, row)
  await startButton(sheet, words).click()
  const chip = catalogChip(sheet)
  await expect(chip).toHaveAttribute('data-state', /^(done|settled|failed)$/, { timeout: 60_000 })
  const failed = (await chip.getAttribute('data-state')) === 'failed'
  const reason = failed ? await failedChipTooltip(page, sheet, words.retry) : ''
  await closeScriptSheet(page, sheet)
  await closeConfigSheet(page, dialog)
  return reason
}

/** Delete the workbench session and the Tests a spec made. */
export async function cleanUp(request: APIRequestContext, createdTests: string[]): Promise<void> {
  await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
  for (const testId of createdTests.splice(0)) {
    await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
  }
}
