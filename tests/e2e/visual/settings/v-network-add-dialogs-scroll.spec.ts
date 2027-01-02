/** V-NETWORK-ADD-DIALOGS-SCROLL: Add Certificate and Add Hosts keep the title and footer in view under long input (NET-4, NET-8). */

import { test, expect, type APIRequestContext, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../helpers/config'

const CERTIFICATE_COUNT = 12
const BAD_LINE_COUNT = 20
const HEIGHT_LIMIT = 0.85
const BAD_LINES = Array.from({ length: BAD_LINE_COUNT }, (_, index) => `not-a-host-line-${index + 1}`).join('\n')

interface CertificateRow {
  id: string
  name: string
}

interface CertificateParse {
  certificates: { id: string; name: string }[]
  errors: { index: number | null; message: string }[]
}

async function getJson<T>(request: APIRequestContext, route: string): Promise<T> {
  const response = await request.get(`${BACKEND_URL}${route}`)
  expect(response.status(), `GET ${route}`).toBe(200)
  return (await response.json()) as T
}

/** PEM text of twelve built-in authorities that the parse endpoint reads without an error. */
async function twelveAuthorities(request: APIRequestContext): Promise<string> {
  const rows = (await getJson<{ certificates: CertificateRow[] }>(request, '/network/certificates/builtin')).certificates
  const pems: string[] = []
  for (const row of rows.slice(0, CERTIFICATE_COUNT + 8)) {
    pems.push((await getJson<{ pem: string }>(request, `/network/certificates/${row.id}`)).pem)
  }
  const parsed = await request.post(`${BACKEND_URL}/network/certificates/parse`, { data: { text: pems.join('\n') } })
  expect(parsed.status(), 'POST /network/certificates/parse').toBe(200)
  const readable = new Set(((await parsed.json()) as CertificateParse).certificates.map((certificate) => certificate.id))
  const chosen = rows
    .slice(0, CERTIFICATE_COUNT + 8)
    .map((row, index) => ({ row, pem: pems[index] }))
    .filter(({ row }) => readable.has(row.id))
    .slice(0, CERTIFICATE_COUNT)
  expect(chosen, `${CERTIFICATE_COUNT} built-in authorities parse cleanly`).toHaveLength(CERTIFICATE_COUNT)
  return chosen.map(({ pem }) => pem.trim()).join('\n')
}

/** Pastes the text into the Add Hosts editor the way a clipboard paste arrives. */
async function pasteLines(dialog: Locator, text: string): Promise<void> {
  const editor = dialog.getByRole('textbox', { name: 'Host key lines' })
  await editor.click()
  await editor.evaluate((element, value) => {
    const data = new DataTransfer()
    data.setData('text/plain', value)
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, text)
  await expect
    .poll(async () => dialog.locator('.cm-content .cm-line').allTextContents(), {
      message: 'the editor holds every pasted line',
    })
    .toEqual(text.split('\n'))
}

/** The dialog stays within 85% of the window, its title and footer in view; `last` scrolls into view inside it. */
async function expectFramedDialog(page: Page, dialog: Locator, title: string, last: Locator): Promise<void> {
  const add = dialog.getByTestId('edit-dialog-save')
  const cancel = dialog.getByTestId('edit-dialog-cancel')
  const heading = dialog.getByRole('heading', { name: title, exact: true })

  await expect(add, 'Add stays in the window').toBeInViewport({ ratio: 1 })
  await expect(cancel, 'Cancel stays in the window').toBeInViewport({ ratio: 1 })
  await expect(heading, 'the title stays in the window').toBeInViewport({ ratio: 1 })

  const window = page.viewportSize()!
  const box = (await dialog.boundingBox())!
  expect(box.height, 'the dialog keeps within 85% of the window').toBeLessThanOrEqual(window.height * HEIGHT_LIMIT + 1)
  expect(box.y, 'the dialog top is in the window').toBeGreaterThanOrEqual(0)
  const addBox = (await add.boundingBox())!
  expect(addBox.y + addBox.height, 'the footer sits inside the dialog').toBeLessThanOrEqual(box.y + box.height + 1)

  await last.scrollIntoViewIfNeeded()
  await expect(last, 'the last item scrolls into view').toBeInViewport({ ratio: 1 })
  await expect(add, 'Add stays in view while the body scrolls').toBeInViewport({ ratio: 1 })
  await expect(cancel, 'Cancel stays in view while the body scrolls').toBeInViewport({ ratio: 1 })
  await expect(heading, 'the title stays in view while the body scrolls').toBeInViewport({ ratio: 1 })
}

test.describe('V-NETWORK-ADD-DIALOGS-SCROLL: long input in the Network add dialogs', () => {
  test('Add Certificate with twelve certificates keeps the title, every row and the footer', async ({
    page,
    request,
  }) => {
    const text = await twelveAuthorities(request)
    await page.goto('/settings/network/certificates')
    const tab = page.getByTestId('network-certificates-tab')
    const additional = tab.getByTestId('additional-certificates-table')
    await expect(additional.getByText('No additional certificates', { exact: true })).toBeVisible()
    await additional.getByRole('button', { name: 'Add certificate', exact: true }).first().click()
    const dialog = page.getByRole('dialog', { name: 'Add Certificate', exact: true })
    await expect(dialog).toBeVisible()

    const parsed = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/network/certificates/parse'),
    )
    await dialog.getByRole('textbox', { name: 'Certificate PEM', exact: true }).fill(text)
    const result = (await (await parsed).json()) as CertificateParse
    expect(result.errors).toEqual([])
    expect(result.certificates).toHaveLength(CERTIFICATE_COUNT)
    const rows = dialog.locator('tbody tr[data-row-id]')
    await expect(rows, 'the preview keeps every certificate').toHaveCount(CERTIFICATE_COUNT)

    await expectFramedDialog(page, dialog, 'Add Certificate', rows.last())
    await expect(rows).toHaveCount(CERTIFICATE_COUNT)
    await expect(dialog.getByTestId('edit-dialog-save')).toBeEnabled()

    await dialog.getByTestId('edit-dialog-cancel').click()
    await expect(dialog).toBeHidden()
    await expect(additional.locator('tbody tr[data-row-id]')).toHaveCount(0)
  })

  test('Add Hosts with twenty bad lines keeps the title, every line and the footer', async ({ page }) => {
    await page.goto('/settings/network/ssh-hosts')
    const table = page.getByTestId('network-ssh-hosts-tab').getByTestId('trusted-hosts-table')
    await table.getByRole('button', { name: 'Add hosts', exact: true }).first().click()
    const dialog = page.getByRole('dialog', { name: 'Add Hosts', exact: true })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Paste lines' }).click()
    await expect(dialog.getByRole('button', { name: 'Paste lines' })).toHaveAttribute('aria-pressed', 'true')

    await pasteLines(dialog, BAD_LINES)
    const lines = dialog.locator('[aria-live="polite"] p')
    await expect(lines, 'one failure line per bad line').toHaveCount(BAD_LINE_COUNT)
    await expect(lines.first()).toHaveText(/^Line 1: /)
    await expect(lines.last()).toHaveText(new RegExp(`^Line ${BAD_LINE_COUNT}: `))

    await expectFramedDialog(page, dialog, 'Add Hosts', lines.last())
    await expect(lines).toHaveCount(BAD_LINE_COUNT)
    await expect(dialog.getByTestId('edit-dialog-save')).toBeDisabled()

    await dialog.getByTestId('edit-dialog-cancel').click()
    await expect(dialog).toBeHidden()
  })
})
