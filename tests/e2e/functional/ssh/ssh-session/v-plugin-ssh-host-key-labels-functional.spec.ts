/** V-PLUGIN-SSH-HOST-KEY-LABELS-FUNCTIONAL: Host Key Verification shows Strict, Accept New, Disabled; storage and MCP keep the raw values (SSH-2, SSH-12, REQ-3.4.1.3). */

import { randomUUID } from 'crypto'
import fs from 'fs'
import path from 'path'
import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { paramRow } from '../../../helpers/config-sheet'
import { BACKEND_PORT, BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { openTest, validateTest } from '../../../helpers/fn-seed'
import { callTool, enableMcpUntilRestart, resetMcpSettings } from '../../../helpers/mcp'
import { resetOwnership } from '../../../helpers/ownership'
import { waitForTooltipText } from '../../../helpers/tooltip-wait'
import {
  deleteTest,
  expandGroup,
  openConfig,
  persistedValues,
  saveConfig,
  saveWorkbench,
} from '../../../integration/block-settings/file-picker/picker'

// The MCP listener port sits 765 above the shard backend port.
const MCP_PORT = Number(BACKEND_PORT) + 765

const ROW = 'host_key_verification'
const ROW_LABEL = 'Host Key Verification'
const LABELS = ['Strict', 'Accept New', 'Disabled']
const RAW: Record<string, string> = { Strict: 'strict', 'Accept New': 'accept-new', Disabled: 'disabled' }
const RAW_VALUES = ['strict', 'accept-new', 'disabled']

const HELP_TEXT =
  "Host key policy: Strict requires the host to be in WAVE's trusted hosts list, Accept New adds an unknown " +
  "host's key to that list the first time and refuses it later if it changes, Disabled skips verification. " +
  'While trusted hosts are locked in Settings, Accept New acts as Strict. Default: Disabled; a newly placed ' +
  'block takes the Settings default.'
const HELP_PAGE_LINE =
  "Host Key Verification: Strict / Accept New / Disabled, checked against WAVE's trusted hosts list; while " +
  'trusted hosts are locked in Settings, Accept New acts as Strict (default: Disabled; a newly placed block ' +
  'takes the Settings default)'
const MCP_DESCRIPTION =
  "Host key policy: 'strict' requires the host to be in WAVE's trusted hosts list, 'accept-new' adds an unknown " +
  "host's key to that list the first time and refuses it later if it changes, 'disabled' skips verification. " +
  "While trusted hosts are locked in Settings, 'accept-new' acts as 'strict'. Default: 'disabled'; a newly " +
  'placed block takes the Settings default.'

type Json = Record<string, any>

function readFixture(): Json {
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture-host-key-labels.json'), 'utf-8')) as Json
}

const NODE_ID = (readFixture().workflow.nodes as Json[])[0].id as string

async function seed(request: APIRequestContext): Promise<string> {
  await ensureEnvironment(request)
  const fixture = readFixture()
  const created = await request.post(`${BACKEND_URL}/tests`, {
    data: { ...fixture, name: `${fixture.name} ${randomUUID().slice(0, 8)}` },
  })
  const body = await created.json().catch(() => null)
  expect(created.ok(), `POST /tests: ${created.status()} ${JSON.stringify(body)}`).toBeTruthy()
  expect(body.repairs ?? [], 'POST /tests repaired the fixture').toEqual([])
  const testId = (body.data?.id ?? body.id) as string
  const validation = await validateTest(request, testId, 'load')
  expect(validation.status, `validate answered ${validation.status}`).toBe(200)
  expect(validation.errors, JSON.stringify(validation.errors)).toEqual([])
  return testId
}

const hostKeyChoice = (sheet: Locator): Locator => sheet.getByRole('combobox', { name: ROW_LABEL })
const openList = (page: Page): Locator => page.locator('[role="listbox"]:not([cmdk-list])')

async function openAdvanced(page: Page): Promise<Locator> {
  const sheet = await openConfig(page, NODE_ID)
  await expandGroup(sheet, 'Advanced')
  return sheet
}

async function storedHostKey(request: APIRequestContext, testId: string): Promise<unknown> {
  return (await persistedValues(request, testId))[NODE_ID]?.[ROW]
}

function recipeHostKey(testId: string): string {
  const readback = callTool(MCP_PORT, 'get_test_recipe', { test_ref: testId })
  expect(readback.isError, JSON.stringify(readback.payload)).toBe(false)
  const match = /^\s+host_key_verification: ['"]?([\w-]+)['"]?$/m.exec(readback.payload.recipe as string)
  expect(match, `the recipe names the host key action:\n${readback.payload.recipe}`).toBeTruthy()
  return match![1]
}

test.describe('V-PLUGIN-SSH-HOST-KEY-LABELS-FUNCTIONAL: the host key choice shows labels and stores raw values', () => {
  const created: string[] = []

  test.beforeEach(async ({ page, request }) => {
    await resetOwnership(request)
    await enableMcpUntilRestart(page, MCP_PORT)
  })

  test.afterEach(async ({ page, request }) => {
    await resetMcpSettings(page)
    for (const testId of created.splice(0)) await deleteTest(request, testId)
    await resetOwnership(request)
  })

  test('closed and open the row shows the labels; each pick saves the raw value and reloads as its label', async ({
    page,
    request,
  }) => {
    const testId = await seed(request)
    created.push(testId)
    expect(await storedHostKey(request, testId), 'the seeded Block holds disabled').toBe('disabled')

    await openTest(page, testId)
    let sheet = await openAdvanced(page)
    await expect(paramRow(sheet, ROW), 'the row sits in the Advanced group').toBeVisible()

    await expect(hostKeyChoice(sheet), 'the closed choice shows the label').toHaveText('Disabled')

    await test.step('open, the choice lists the three labels in order', async () => {
      await hostKeyChoice(sheet).click()
      await expect(openList(page)).toBeVisible()
      await expect(openList(page).getByRole('option')).toHaveText(LABELS)
      await page.keyboard.press('Escape')
      await expect(openList(page)).toHaveCount(0)
      await expect(hostKeyChoice(sheet)).toHaveText('Disabled')
    })

    await test.step('the row help speaks of the labels', async () => {
      await paramRow(sheet, ROW).locator('td:first-child .cursor-help').hover()
      await waitForTooltipText(page, HELP_TEXT, 'the Host Key Verification help', 5_000)
      await page.mouse.move(0, 0)
    })

    for (const label of ['Strict', 'Accept New', 'Disabled']) {
      await test.step(`pick ${label}: saved as ${RAW[label]}, read back as ${label} after a reload`, async () => {
        await hostKeyChoice(sheet).click()
        await openList(page).getByRole('option', { name: label, exact: true }).click()
        await expect(openList(page)).toHaveCount(0)
        await expect(hostKeyChoice(sheet)).toHaveText(label)
        await saveConfig(sheet)
        await saveWorkbench(page)

        expect(await storedHostKey(request, testId), 'the saved Test keeps the raw value').toBe(RAW[label])
        expect(recipeHostKey(testId), 'the MCP recipe keeps the raw value').toBe(RAW[label])

        await page.reload()
        await waitForCanvasLoad(page)
        sheet = await openAdvanced(page)
        await expect(hostKeyChoice(sheet), 'the reloaded sheet shows the label').toHaveText(label)
      })
    }

    await test.step('the help page line speaks of the labels', async () => {
      await sheet.getByRole('button', { name: 'Details', exact: true }).click()
      const docs = page.getByRole('dialog', { name: 'SSH Session Open - Documentation' })
      await expect(docs).toBeVisible()
      await expect(docs.getByRole('listitem').filter({ hasText: /^Host Key Verification:/ })).toHaveText(
        HELP_PAGE_LINE,
      )
      await page.keyboard.press('Escape')
      await expect(docs).toBeHidden()
    })

    await test.step('the MCP block catalog keeps the raw values and their description', () => {
      const block = callTool(MCP_PORT, 'get_block', { block_id: 'ssh-session-open' })
      expect(block.isError, JSON.stringify(block.payload)).toBe(false)
      const row = ((block.payload.parameters ?? []) as Json[]).find((param) => param.name === ROW)
      expect(row, 'get_block lists host_key_verification').toBeTruthy()
      expect(row!.enum_values).toEqual(RAW_VALUES)
      expect(row!.default).toBe('disabled')
      expect(row!.description).toBe(MCP_DESCRIPTION)
    })
  })
})
