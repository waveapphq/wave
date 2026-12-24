/** V-SESS-DRAFT-SECRETS-FUNCTIONAL: a person's typed secrets never stream in clear, and whoever continues the draft runs and saves them (REQ-5.2.7.15, REQ-5.2.7.16, REQ-3.1.3.5). */

import { randomUUID } from 'node:crypto'
import fs from 'fs'
import path from 'path'
import type { BrowserContext } from '@playwright/test'
import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL } from '../../../helpers/config'
import { paramRow } from '../../../helpers/config-sheet'
import { finishRun, startRun } from '../../../helpers/k8s-run'
import { recordRuns } from '../../../helpers/log-reader'
import { SEL, ownershipState, resetOwnership, waitUntilHeld } from '../../../helpers/ownership'
import { stringParamBox } from '../../../helpers/param-config'
import { SECRET_ENVELOPE, SECRET_MASK } from '../../../helpers/secret-canary'
import {
  createSimpleVariable,
  editProtectedValue,
  openEditWindow,
  saveWindow,
  setWindowValue,
} from '../../../helpers/variable-create'
import { digIn, openBlockSheet, popToBreadcrumbSegment, saveBlockSheet, saveBtn, saveTest } from '../../../helpers/workbench'
import { importFixture, openHolder, openWatcher } from '../../mcp/watch-mode/helpers'

const SETTER = 'set-token'
const FN = 'keyed-fn'
const FN_BODY = 'fn-tails'
const SSH = 'open-ssh'
const TEST_NAME = /^Draft secrets/
const ROOT_LINE = 'typed_token='

/** One made-up value per place a person types a secret into a Test. */
interface Secrets {
  variable: string
  credential: string
  setterRow: string
  functionInput: string
  functionLocal: string
}

interface DraftNode {
  id: string
  data: {
    config: { values: Record<string, unknown> }
    localDefinition?: { variables: Array<{ name: string; value?: unknown }> }
  }
}

interface DraftSnapshot {
  event?: string
  nodes: DraftNode[]
  variables: Array<{ name: string; value?: unknown }>
}

const open: BrowserContext[] = []
const track = (context: BrowserContext): void => {
  open.push(context)
}
const created: string[] = []

function newSecrets(): Secrets {
  return {
    variable: `variable-${randomUUID()}`,
    credential: `credential-${randomUUID()}`,
    setterRow: `setter-row-${randomUUID()}`,
    functionInput: `function-input-${randomUUID()}`,
    functionLocal: `function-local-${randomUUID()}`,
  }
}

const tail = (value: string): string => value.slice(-12)

/** Every socket frame the tab gets, from before it loads. */
function recordFrames(page: Page, frames: string[]): void {
  page.on('websocket', (socket) => {
    socket.on('framereceived', ({ payload }) => frames.push(String(payload)))
  })
}

/** The last draft the tab got that names `marker`. */
function draftNaming(frames: readonly string[], marker: string): DraftSnapshot | undefined {
  return frames
    .filter((frame) => frame.includes('draft_snapshot') && frame.includes(marker))
    .map((frame) => (JSON.parse(frame) as { payload: DraftSnapshot }).payload)
    .at(-1)
}

async function waitForDraft(frames: readonly string[], marker: string, who: string): Promise<DraftSnapshot> {
  await expect
    .poll(() => draftNaming(frames, marker) !== undefined, {
      timeout: 15_000,
      message: `${who} got the holder's draft with every edit in it`,
    })
    .toBe(true)
  return draftNaming(frames, marker) as DraftSnapshot
}

/** The kinds of secret that reached a tab in clear. */
function leakedKinds(frames: readonly string[], secrets: Secrets): string[] {
  return Object.entries(secrets)
    .filter(([, value]) => frames.some((frame) => frame.includes(value as string)))
    .map(([kind]) => kind)
}

function valuesOf(nodes: readonly DraftNode[], id: string): Record<string, unknown> {
  const node = nodes.find((candidate) => candidate.id === id)
  expect(node, `the Test holds the Block ${id}`).toBeTruthy()
  return (node as DraftNode).data.config.values
}

function functionLocal(nodes: readonly DraftNode[]): unknown {
  const locals = nodes.find((candidate) => candidate.id === FN)?.data.localDefinition?.variables ?? []
  return locals.find((entry) => entry.name === 'fn_local')?.value
}

/** Variables and Function locals travel as the mask, settings of a Block as a sealed value. */
function expectSecretForms(draft: DraftSnapshot): void {
  expect(draft.variables.find((entry) => entry.name === 'typed_token')?.value).toBe(SECRET_MASK)
  expect(functionLocal(draft.nodes)).toBe(SECRET_MASK)
  const sealed = [
    valuesOf(draft.nodes, SSH).password,
    (valuesOf(draft.nodes, SETTER).variables as Record<string, unknown>).row_token,
    valuesOf(draft.nodes, FN).fn_key,
  ]
  expect(sealed.map((value) => String(value).startsWith(SECRET_ENVELOPE)), JSON.stringify(sealed)).toEqual([
    true,
    true,
    true,
  ])
}

/** Clear a masked setting through Delete & Edit and type its new value. */
async function retypeSetting(page: Page, scope: Locator, box: Locator, value: string): Promise<void> {
  await scope.getByRole('button', { name: /Edit protected value$/ }).click()
  const question = page.getByRole('dialog', { name: 'Edit Protected Value?' })
  await question.getByRole('button', { name: 'Delete & Edit', exact: true }).click()
  await expect(question).toHaveCount(0)
  await expect(box).toHaveValue('')
  await box.fill(value)
  await expect(box).toHaveValue(value)
}

async function retypeVariable(page: Page, name: string, value: string): Promise<void> {
  const win = await openEditWindow(page, name)
  await editProtectedValue(page, win)
  await setWindowValue(page, win, value)
  await saveWindow(page, win)
}

/** Type a new value over each of the Test's stored secrets, saving nothing. */
async function typeSecrets(page: Page, secrets: Secrets): Promise<void> {
  await retypeVariable(page, 'typed_token', secrets.variable)

  const ssh = await openBlockSheet(page, SSH)
  await retypeSetting(page, paramRow(ssh, 'password'), stringParamBox(ssh, 'password'), secrets.credential)
  await saveBlockSheet(ssh)
  await expect(ssh).toHaveCount(0)

  const setter = await openBlockSheet(page, SETTER)
  await retypeSetting(page, setter, setter.getByTestId('param-input-varset-value-0'), secrets.setterRow)
  await saveBlockSheet(setter)
  await expect(setter).toHaveCount(0)

  const keyed = await openBlockSheet(page, FN)
  await retypeSetting(page, paramRow(keyed, 'fn_key'), stringParamBox(keyed, 'fn_key'), secrets.functionInput)
  await saveBlockSheet(keyed)
  await expect(keyed).toHaveCount(0)

  await digIn(page, FN)
  await expect(page.getByTestId(`workflow-node-${FN_BODY}`)).toBeVisible()
  await retypeVariable(page, 'fn_local', secrets.functionLocal)
  await popToBreadcrumbSegment(page, TEST_NAME)
  await expect(page.getByTestId(`workflow-node-${SETTER}`)).toBeVisible()
}

/** Add a plain variable, so a draft that names it holds every edit made before it. */
async function markDraft(page: Page): Promise<string> {
  const marker = `mark_${randomUUID().slice(0, 8)}`
  await createSimpleVariable(page, marker, { value: 'plain' })
  return marker
}

/** The unsaved edits are in the tab's own storage, so a reload can bring them back. */
async function waitForStoredDraft(page: Page, testId: string, marker: string): Promise<void> {
  await expect
    .poll(() => page.evaluate((id) => localStorage.getItem(`wave-workbench-draft:${id}`) ?? '', testId), {
      message: 'the tab keeps its unsaved edits for a reload',
    })
    .toContain(marker)
}

/** Reload the holding tab and bring its unsaved edits back, answering the newer-version question when it asks. */
async function reloadHolder(page: Page, marker: string): Promise<void> {
  await page.reload()
  const restore = page.getByRole('button', { name: 'Restore my edits', exact: true })
  const row = page.locator(`[aria-label="Variable ${marker}"]`)
  await expect(restore.or(row).first()).toBeVisible({ timeout: 30_000 })
  if (await restore.isVisible()) await restore.click()
  await waitForCanvasLoad(page)
  await expect(row, 'the unsaved edits are back').toBeVisible()
  await expect(saveBtn(page), 'and still unsaved').toBeEnabled()
}

/** The Run reads the typed values: each Log prints their last 12 characters. */
async function expectRunUses(page: Page, secrets: Secrets): Promise<void> {
  const status = await startRun(page)
  const lines = await finishRun(page, status, ROOT_LINE)
  expect(lines).toContain(`fn_key=${tail(secrets.functionInput)} fn_local=${tail(secrets.functionLocal)}`)
  expect(lines).toContain(`typed_token=${tail(secrets.variable)} row_token=${tail(secrets.setterRow)}`)
}

/** Save stores the typed values, read back from the plaintext export. */
async function expectSaveStores(
  page: Page,
  request: APIRequestContext,
  testId: string,
  secrets: Secrets,
): Promise<void> {
  await saveTest(page)
  const response = await request.get(`${BACKEND_URL}/tests/${testId}/export?format=json&secrets=plaintext`)
  expect(response.ok(), `GET /tests/${testId}/export: ${response.status()}`).toBeTruthy()
  const saved = JSON.parse(await response.text()) as {
    workflow: { nodes: DraftNode[] }
    variables: Record<string, { value?: unknown }>
  }
  const { nodes } = saved.workflow
  expect({
    variable: saved.variables.typed_token.value,
    credential: valuesOf(nodes, SSH).password,
    setterRow: (valuesOf(nodes, SETTER).variables as Record<string, unknown>).row_token,
    functionInput: valuesOf(nodes, FN).fn_key,
    functionLocal: functionLocal(nodes),
  }).toEqual(secrets)
}

/** The watching tab asks for the session and the holder hands it over. */
async function handOver(from: Page, to: Page): Promise<void> {
  await to.locator(SEL.takeOver).click()
  const asked = from.getByRole('alertdialog', { name: 'Another session wants to take over' })
  await asked.getByRole('button', { name: 'Hand over', exact: true }).click()
  const told = to.getByRole('alertdialog', { name: 'You now hold the session' })
  await told.getByRole('button', { name: 'Start editing', exact: true }).click()
  await expect(told).toHaveCount(0)
  await expect(to.locator(SEL.banner)).toHaveCount(0)
}

interface Stage {
  testId: string
  secrets: Secrets
  holder: Page
  watcher: Page
  watcherFrames: string[]
  marker: string
}

/** A holder with every kind of secret typed and unsaved, and a tab that watched it being typed. */
async function typeWhileWatched(
  browser: Parameters<typeof openHolder>[0],
  request: APIRequestContext,
): Promise<Stage> {
  const fixture = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture-draft-secrets.json'), 'utf-8'))
  const testId = await importFixture(request, fixture)
  created.push(testId)
  const holder = await openHolder(browser, testId, track, recordRuns)
  await waitUntilHeld(request)
  const watcherFrames: string[] = []
  const watcher = await openWatcher(browser, track, async (page) => {
    recordFrames(page, watcherFrames)
    await recordRuns(page)
  })
  await expect(watcher.locator(SEL.bannerPerson)).toBeVisible()

  const secrets = newSecrets()
  await typeSecrets(holder, secrets)
  const marker = await markDraft(holder)
  await waitForDraft(watcherFrames, marker, 'the watching tab')
  return { testId, secrets, holder, watcher, watcherFrames, marker }
}

test.describe('V-SESS-DRAFT-SECRETS-FUNCTIONAL: secrets of an unsaved draft', () => {
  test.beforeEach(async ({ request }) => {
    test.setTimeout(240_000)
    await resetOwnership(request)
  })

  test.afterEach(async ({ request }) => {
    for (const context of open.splice(0)) await context.close().catch(() => undefined)
    await resetOwnership(request)
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    for (const id of created.splice(0)) await request.delete(`${BACKEND_URL}/tests/${id}`).catch(() => undefined)
  })

  test('no watching or late-joining tab gets a typed secret in clear, and the tab that takes over runs and saves the real values', async ({
    browser,
    request,
  }) => {
    const { testId, secrets, holder, watcher, watcherFrames, marker } = await typeWhileWatched(browser, request)

    await test.step('the watching tab got every secret masked or sealed', async () => {
      expect(leakedKinds(watcherFrames, secrets), 'secrets the watching tab got in clear').toEqual([])
      expectSecretForms(await waitForDraft(watcherFrames, marker, 'the watching tab'))
    })

    await test.step('a tab that joins later gets the same draft with no secret in clear', async () => {
      const lateFrames: string[] = []
      await openWatcher(browser, track, (page) => recordFrames(page, lateFrames))
      const draft = await waitForDraft(lateFrames, marker, 'the late tab')
      expect(leakedKinds(lateFrames, secrets), 'secrets the late tab got in clear').toEqual([])
      expectSecretForms(draft)
    })

    await handOver(holder, watcher)
    await expectRunUses(watcher, secrets)
    await expectSaveStores(watcher, request, testId, secrets)
    expect(leakedKinds(watcherFrames, secrets), 'secrets the taking tab got in clear').toEqual([])
  })

  test('after a reload the tab that typed the secrets still runs and saves the real values', async ({
    browser,
    request,
  }) => {
    const { testId, secrets, holder, watcherFrames, marker } = await typeWhileWatched(browser, request)
    expect(leakedKinds(watcherFrames, secrets), 'secrets the watching tab got in clear').toEqual([])
    const holderId = (await ownershipState(request)).holder?.id

    await waitForStoredDraft(holder, testId, marker)
    await reloadHolder(holder, marker)
    await expect.poll(async () => (await ownershipState(request)).holder?.id).toBe(holderId)
    await waitForDraft(watcherFrames, await markDraft(holder), 'the watching tab after the reload')
    expect(leakedKinds(watcherFrames, secrets), 'secrets the watching tab got in clear after the reload').toEqual([])

    await expectRunUses(holder, secrets)
    await expectSaveStores(holder, request, testId, secrets)
  })

  test('after a reload the tab that took the draft over still runs and saves the real values', async ({
    browser,
    request,
  }) => {
    const { testId, secrets, holder, watcher, watcherFrames, marker } = await typeWhileWatched(browser, request)
    expect(leakedKinds(watcherFrames, secrets), 'secrets the watching tab got in clear').toEqual([])

    await handOver(holder, watcher)
    const takerId = (await ownershipState(request)).holder?.id
    await waitForStoredDraft(watcher, testId, marker)
    await reloadHolder(watcher, marker)
    await expect.poll(async () => (await ownershipState(request)).holder?.id).toBe(takerId)

    await expectRunUses(watcher, secrets)
    await expectSaveStores(watcher, request, testId, secrets)
    expect(leakedKinds(watcherFrames, secrets), 'secrets the taking tab got in clear').toEqual([])
  })
})
