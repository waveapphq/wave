/** V-FILE-PATH-HINTS: file field hints and path help on K8s Copy, SFTP and the TLS rows (REQ-3.4.2.2, REQ-3.4.3.12). */

import { test, expect, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { dragPaletteItemToCanvas, waitForCanvasLoad } from '../../helpers/canvas'
import { configSheet, openSelectedBlockSheet } from '../../helpers/workbench'
import { BACKEND_URL } from '../../helpers/config'
import { checkbox, editPreview, enumTrigger, groupHeader, paramRow, pickEnum } from '../../helpers/config-sheet'
import { waitForTooltipClosed, waitForTooltipText } from '../../helpers/tooltip-wait'

const READ_HINT = 'testdata://…, artifact://…, or a path'
const WRITE_HINT = 'artifact://…, or a path'

const NAME_BYTE = String.raw`A name byte that is not UTF-8 shows as \xNN, and \xNN here reads back as that byte.`

const K8S_DIRECTION_HELP =
  'Which way the file moves: out of the pod onto the WAVE host, or from the WAVE host into the pod.'
const K8S_SOURCE_TO_POD_HELP =
  'The file or directory on the WAVE host to copy: an artifact path, or an absolute or relative path where the block runs.'
const K8S_TARGET_FROM_POD_HELP = `Where to put it on the WAVE host: an artifact path, or an absolute or relative path where the block runs. ${NAME_BYTE}`

const SFTP_DELETE_PATH_HELP =
  "File or folder on the server to delete; a folder goes with everything inside it, and *, ? and [...] delete every match. A path that names the account's home, a folder above it or the server root (such as empty, ., .., ~ or /) is refused. " +
  NAME_BYTE
const SFTP_MOVE_SOURCE_HELP =
  "File or folder on the server to move or rename. A path that names the account's home, a folder above it or the server root is refused. " +
  NAME_BYTE

const TLS_HELP: Record<string, string> = {
  ca_cert:
    'CA certificate (file path, testdata:// or artifact:// file, variable reference, or PEM string); a relative path starts at the home folder of the account the block runs as. When set, it is the only certificate this block trusts',
  client_cert:
    'Client certificate for mutual TLS (file path, testdata:// or artifact:// file, variable reference, or PEM string); a relative path starts at the home folder of the account the block runs as',
  client_key:
    'Private key for the client certificate (file path, testdata:// or artifact:// file, or PEM string); a relative path starts at the home folder of the account the block runs as',
}

const TLS_GROUP = 'TLS / Certificates'
const OPEN_TOOLTIP = '[data-slot="tooltip-content"]:not([data-state="closed"])'

/** Drop one Block from the palette on an empty workbench and open its config sheet. */
async function openPaletteBlock(page: Page, term: string, testId: string): Promise<Locator> {
  await page.request.delete(`${BACKEND_URL}/workbench/session`).catch(() => {})
  await page.goto('/workbench')
  await page.evaluate(() => localStorage.clear())
  await page.goto('/workbench')
  await waitForCanvasLoad(page)

  const canvas = page.locator('[data-testid="workflow-canvas"]')
  const box = await canvas.boundingBox()
  await dragPaletteItemToCanvas(page, { term, testId }, { x: box!.width / 2, y: box!.height / 2 })

  const node = page.locator('[data-testid^="workflow-node-"][data-nodetype]').first()
  await node.locator('button').first().dispatchEvent('click')
  await expect(node).toHaveAttribute('data-selected', 'true')

  await openSelectedBlockSheet(page)
  const sheet = configSheet(page)
  await expect(sheet).toBeVisible()
  return sheet
}

/** Expand a collapsible group card. Idempotent. */
async function expandGroup(sheet: Locator, group: string): Promise<void> {
  const header = groupHeader(sheet, group)
  await header.scrollIntoViewIfNeeded()
  if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click()
  await expect(header).toHaveAttribute('aria-expanded', 'true')
}

const expandTls = (sheet: Locator): Promise<void> => expandGroup(sheet, TLS_GROUP)

/** SQL shows its TLS rows only once the TLS tick is on. */
async function expandTlsAndTick(sheet: Locator): Promise<void> {
  await expandGroup(sheet, TLS_GROUP)
  await checkbox(sheet, 'tls').click()
  await expect(checkbox(sheet, 'tls')).toHaveAttribute('data-state', 'checked')
}

/** An empty file field paints the given hint. */
async function expectHint(sheet: Locator, name: string, hint: string): Promise<void> {
  const box = editPreview(sheet, name)
  await box.scrollIntoViewIfNeeded()
  await expect(box, `${name} holds no value`).toHaveValue('')
  await expect(box, `${name} hint`).toHaveAttribute('placeholder', hint)
}

/** Hover a row's info badge, read its one accessible tooltip copy, then let it close. */
async function expectBadge(page: Page, sheet: Locator, name: string, text: string): Promise<void> {
  const badge = paramRow(sheet, name).locator('td:first-child .cursor-help')
  await badge.scrollIntoViewIfNeeded()
  await expect(badge, `${name} info badge`).toHaveCount(1)
  await badge.hover()
  await waitForTooltipText(page, text, `${name} help`, 5_000)
  await expect(page.locator(`${OPEN_TOOLTIP} [role="tooltip"]`), `${name} help`).toHaveText(text)
  const box = await sheet.boundingBox()
  await page.mouse.move(box!.x + 8, box!.y + box!.height - 8)
  await waitForTooltipClosed(page, `${name} help closes`, 5_000)
}

test.describe('V-FILE-PATH-HINTS: file field hints and path help', () => {
  test('K8s Copy: Target Path on From Pod and Source Path on To Pod show the file field hint', async ({ page }) => {
    const sheet = await openPaletteBlock(page, 'k8s', 'palette-item-k8s-copy')
    await expect(enumTrigger(sheet, 'direction')).toHaveText('From Pod')
    await expectHint(sheet, 'target_path', WRITE_HINT)

    await pickEnum(page, sheet, 'direction', 'To Pod')
    await expectHint(sheet, 'source_path', READ_HINT)
  })

  test('K8s Copy: Direction, Source Path and Target Path help name the WAVE host', async ({ page }) => {
    const sheet = await openPaletteBlock(page, 'k8s', 'palette-item-k8s-copy')
    await expect(enumTrigger(sheet, 'direction')).toHaveText('From Pod')
    await expectBadge(page, sheet, 'direction', K8S_DIRECTION_HELP)
    await expectBadge(page, sheet, 'target_path', K8S_TARGET_FROM_POD_HELP)

    await pickEnum(page, sheet, 'direction', 'To Pod')
    await expectBadge(page, sheet, 'source_path', K8S_SOURCE_TO_POD_HELP)
  })

  test('SFTP: Upload Source shows the read hint', async ({ page }) => {
    const sheet = await openPaletteBlock(page, 'SFTP', 'palette-item-sftp')
    await expect(enumTrigger(sheet, 'operation')).toHaveText('Upload')
    await expectHint(sheet, 'source', READ_HINT)
  })

  test('SFTP: Delete Path and Move Source help name the paths the Block refuses', async ({ page }) => {
    const sheet = await openPaletteBlock(page, 'SFTP', 'palette-item-sftp')
    await pickEnum(page, sheet, 'operation', 'Delete')
    await expectBadge(page, sheet, 'path', SFTP_DELETE_PATH_HELP)

    await pickEnum(page, sheet, 'operation', 'Move')
    await expectBadge(page, sheet, 'source', SFTP_MOVE_SOURCE_HELP)
  })

  for (const block of [
    { title: 'HTTP Client', term: 'http', testId: 'palette-item-http-client', openTls: expandTls },
    { title: 'SQL', term: 'sql', testId: 'palette-item-sql-client', openTls: expandTlsAndTick },
    { title: 'OpenSearch', term: 'opensearch', testId: 'palette-item-opensearch', openTls: expandTls },
  ]) {
    test(`${block.title}: CA Certificate, Client Certificate and Client Key help say where a relative path starts`, async ({
      page,
    }) => {
      const sheet = await openPaletteBlock(page, block.term, block.testId)
      await block.openTls(sheet)
      await expect(paramRow(sheet, 'ca_cert')).toBeVisible()
      for (const [name, text] of Object.entries(TLS_HELP)) {
        await expectBadge(page, sheet, name, text)
      }
    })
  }
})
