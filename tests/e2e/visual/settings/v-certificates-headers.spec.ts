/** V-CERTIFICATES-HEADERS: Certificates subsection titles in the shared header, same look (REQ-5.2.1.42). */

import { test, expect, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { apiPathMatcher } from '../../helpers/api-route'

type Look = Record<string, string>

interface HeaderLook {
  title: Look
  line: Look
}

const TITLE_TEXT_PROPS = ['font-size', 'font-weight', 'line-height', 'letter-spacing', 'color']
const TITLE_BOX_PROPS = ['margin-top', 'margin-bottom']
const LINE_PROPS = ['display', 'justify-content', 'align-items', 'column-gap']
const CONTENT_GAP_PX = 16
const EDGE_TOLERANCE_PX = 1

const BUILTIN_TITLE = 'Built-in Authorities'
const HOST_STORE_TITLE = "WAVE Host's Store"
const ADDITIONAL_TITLE = 'Additional Certificates'
const HOST_CARD = "This WAVE host's store"

// A store on this WAVE host, so its card can be picked whatever the stack's machine holds.
const HOST_STORE = { path: '/etc/ssl/certs/ca-certificates.crt', count: 120, last_changed: null }

const titleIn = (scope: Locator, title: string) => scope.getByRole('heading', { level: 2, name: title, exact: true })

/** The computed look of a section title and of the line it sits on. */
async function headerLook(title: Locator): Promise<HeaderLook> {
  await expect(title).toBeVisible()
  return title.evaluate(
    (heading, props) => {
      const pick = (element: Element, names: string[]) => {
        const style = getComputedStyle(element)
        return Object.fromEntries(names.map((name) => [name, style.getPropertyValue(name)]))
      }
      return {
        title: pick(heading, [...props.text, ...props.box]),
        line: pick(heading.parentElement!, props.line),
      }
    },
    { text: TITLE_TEXT_PROPS, box: TITLE_BOX_PROPS, line: LINE_PROPS },
  )
}

const only = (look: Look, names: string[]): Look => Object.fromEntries(names.map((name) => [name, look[name]]))

/** The shared header as Periodic Backup draws it. */
async function sharedHeaderLook(page: Page): Promise<HeaderLook> {
  await page.goto('/settings/backup')
  const look = await headerLook(titleIn(page.getByTestId('periodic-backup-section'), 'Periodic Backup'))
  expect(look.line.display, 'Periodic Backup sits in the shared header line').toBe('flex')
  return look
}

/** Where the title sits in its section: its left edge against the section's, and the gap to the content under it. */
async function titlePlace(title: Locator): Promise<{ leftOffset: number; contentGap: number }> {
  return title.evaluate((heading) => {
    const section = heading.closest('section')!
    let header: Element = heading
    while (header.parentElement && header.parentElement !== section) header = header.parentElement
    const content = header.nextElementSibling!
    const titleBox = heading.getBoundingClientRect()
    return {
      leftOffset: titleBox.left - section.getBoundingClientRect().left,
      contentGap: content.getBoundingClientRect().top - titleBox.bottom,
    }
  })
}

async function expectSharedHeader(title: Locator, name: string, shared: HeaderLook): Promise<void> {
  const look = await headerLook(title)
  expect.soft(only(look.title, TITLE_TEXT_PROPS), `${name}: the title text looks like Periodic Backup's`).toEqual(
    only(shared.title, TITLE_TEXT_PROPS),
  )
  const place = await titlePlace(title)
  expect.soft(Math.abs(place.leftOffset), `${name}: the title starts at the section's left edge`).toBeLessThanOrEqual(
    EDGE_TOLERANCE_PX,
  )
  expect
    .soft(Math.abs(place.contentGap - CONTENT_GAP_PX), `${name}: the content starts ${CONTENT_GAP_PX}px under the title`)
    .toBeLessThanOrEqual(EDGE_TOLERANCE_PX)

  expect(look.line, `${name}: the title sits in the shared header line`).toEqual(shared.line)
  expect(only(look.title, TITLE_BOX_PROPS), `${name}: the title box has the shared header's margins`).toEqual(
    only(shared.title, TITLE_BOX_PROPS),
  )
}

test.describe('V-CERTIFICATES-HEADERS: Certificates subsection titles', () => {
  test('Built-in Authorities, WAVE Host\'s Store and Additional Certificates use the shared header', async ({
    page,
  }) => {
    await page.route(apiPathMatcher('/network/certificates'), async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback()
        return
      }
      const response = await route.fetch()
      const view = (await response.json()) as { settings: Record<string, unknown> }
      await route.fulfill({ response, json: { ...view, settings: { ...view.settings, host_store: HOST_STORE } } })
    })
    const shared = await sharedHeaderLook(page)

    await page.goto('/settings/network/certificates')
    const tab = page.getByTestId('network-certificates-tab')
    const builtinTable = tab.getByTestId('built-in-authorities-table')
    await expect(builtinTable.locator('tbody tr[data-row-id]').first()).toBeVisible()

    await test.step('built-in list: Built-in Authorities and Additional Certificates', async () => {
      await expectSharedHeader(titleIn(tab, BUILTIN_TITLE), BUILTIN_TITLE, shared)
      await expectSharedHeader(titleIn(tab, ADDITIONAL_TITLE), ADDITIONAL_TITLE, shared)
    })

    await test.step("host store picked: WAVE Host's Store", async () => {
      await tab.getByRole('radio', { name: HOST_CARD, exact: true }).click()
      await expect(titleIn(tab, BUILTIN_TITLE)).toHaveCount(0)
      await expectSharedHeader(titleIn(tab, HOST_STORE_TITLE), HOST_STORE_TITLE, shared)
      await tab.getByRole('button', { name: 'Cancel', exact: true }).click()
      await expect(titleIn(tab, BUILTIN_TITLE)).toBeVisible()
    })
  })
})
