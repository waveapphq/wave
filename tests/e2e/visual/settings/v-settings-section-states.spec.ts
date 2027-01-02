/** V-SETTINGS-SECTION-STATES: six Settings titles in the shared header; Variables and Environments failed loads (SETTINGS-7, SETTINGS-17, SETTINGS-18, LIST-5). */

import { test, expect, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { apiPathMatcher, failApiRoute } from '../../helpers/api-route'
import { ENVIRONMENTS_LIST_ROUTE, SYSTEM_VARIABLES_ROUTE } from '../../helpers/page-block'

const SERVER_STATUS_ROUTE = apiPathMatcher('/server/status')
const SERVER_REASON = 'Server status unreadable: section-states E2E 5c21'
const ENVIRONMENTS_REASON = 'Environment store unreadable: section-states E2E 7a90'
const VARIABLES_REASON = 'System variable store unreadable: section-states E2E 2e64'
const CENTER_TOLERANCE_PX = 2
const SUBTITLE_GAP_PX = 4

interface Section {
  name: string
  url: string
  scope: string
  title: string
  subtitle?: string
  actions: string[]
}

const SECTIONS: Section[] = [
  {
    name: 'Environments',
    url: '/settings/environments',
    scope: 'environments-tab',
    title: 'Environments',
    subtitle: 'Manage environment names used across profiles',
    actions: ['Import', 'New Environment'],
  },
  {
    name: 'System Variables',
    url: '/settings/variables',
    scope: 'system-variables-tab',
    title: 'System Variables',
    subtitle: 'Variables available to all tests, suites, and regressions',
    actions: ['Import'],
  },
  {
    name: 'WAVE Server',
    url: '/settings/server',
    scope: 'wave-server-tab',
    title: 'WAVE Server',
    subtitle: 'The servers behind WAVE - the web interface this browser loads',
    actions: [],
  },
  {
    name: 'Create Backup',
    url: '/settings/backup',
    scope: 'create-backup-section',
    title: 'Create Backup',
    subtitle: 'Select entity types to include in the backup archive.',
    actions: [],
  },
  {
    name: 'Restore from Backup',
    url: '/settings/backup',
    scope: 'restore-backup-section',
    title: 'Restore from Backup',
    subtitle: 'Upload a backup archive to validate and restore entities.',
    actions: [],
  },
  { name: 'About', url: '/settings/about', scope: 'about-tab', title: 'About WAVE', actions: [] },
]

type Look = Record<string, string>

const titleIn = (scope: Locator, title: string) => scope.getByRole('heading', { level: 2, name: title, exact: true })

/** The computed look of a section title and of the line it sits on. */
async function headerLook(title: Locator): Promise<{ title: Look; line: Look }> {
  await expect(title).toBeVisible()
  return title.evaluate((heading) => {
    const pick = (element: Element, names: string[]) => {
      const style = getComputedStyle(element)
      return Object.fromEntries(names.map((name) => [name, style.getPropertyValue(name)]))
    }
    return {
      title: pick(heading, [
        'font-size',
        'font-weight',
        'line-height',
        'letter-spacing',
        'color',
        'margin-top',
        'margin-bottom',
      ]),
      line: pick(heading.parentElement!, ['display', 'justify-content', 'align-items', 'column-gap']),
    }
  })
}

/** The shared header as Periodic Backup draws it. */
async function sharedHeaderLook(page: Page): Promise<{ title: Look; line: Look }> {
  await page.goto('/settings/backup')
  const title = titleIn(page.getByTestId('periodic-backup-section'), 'Periodic Backup')
  const look = await headerLook(title)
  expect(look.line.display, 'Periodic Backup sits in the shared header line').toBe('flex')
  return look
}

async function boxOf(locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  await expect(locator).toBeVisible()
  return (await locator.boundingBox())!
}

const centerOf = (box: { y: number; height: number }) => box.y + box.height / 2

/** The subtitle sits right under the title line in small muted text; actions share the title's centerline. */
async function expectHeaderParts(scope: Locator, section: Section): Promise<void> {
  const title = titleIn(scope, section.title)
  const lineBox = await boxOf(title.locator('xpath=..'))
  const titleBox = await boxOf(title)
  if (section.subtitle) {
    const subtitle = scope.locator('p').filter({ hasText: section.subtitle }).first()
    const subtitleBox = await boxOf(subtitle)
    await expect(subtitle).toHaveCSS('font-size', '14px')
    expect(
      Math.abs(subtitleBox.y - (lineBox.y + lineBox.height) - SUBTITLE_GAP_PX),
      `${section.name}: the subtitle sits ${SUBTITLE_GAP_PX}px under the title line`,
    ).toBeLessThanOrEqual(2)
  }
  for (const action of section.actions) {
    const button = scope.getByRole('button', { name: action, exact: true })
    const box = await boxOf(button)
    expect(
      Math.abs(centerOf(box) - centerOf(titleBox)),
      `${section.name}: ${action} sits on the title's centerline`,
    ).toBeLessThanOrEqual(CENTER_TOLERANCE_PX)
    expect(box.x, `${section.name}: ${action} sits right of the title`).toBeGreaterThan(titleBox.x + titleBox.width)
  }
}

/** What the shared section error draws: card padding, icon, reason and Try Again. */
async function errorLook(card: Locator): Promise<Look> {
  await expect(card).toBeVisible()
  return card.evaluate((element) => {
    const icon = element.querySelector('svg')
    const reason = element.querySelector('p')
    const button = element.querySelector('button')
    const style = (node: Element | null) => (node ? getComputedStyle(node) : null)
    const card = getComputedStyle(element)
    return {
      cardPaddingTop: card.paddingTop,
      cardPaddingBottom: card.paddingBottom,
      cardAlignItems: card.alignItems,
      iconWidth: style(icon)?.width ?? 'none',
      iconHeight: style(icon)?.height ?? 'none',
      iconColor: style(icon)?.color ?? 'none',
      reasonFontSize: style(reason)?.fontSize ?? 'none',
      reasonColor: style(reason)?.color ?? 'none',
      buttonHeight: style(button)?.height ?? 'none',
      buttonFontSize: style(button)?.fontSize ?? 'none',
    }
  })
}

/** The WAVE Server section error, the shared look the failed lists must match. */
async function sharedErrorLook(page: Page): Promise<Look> {
  await failApiRoute(page, SERVER_STATUS_ROUTE, { detail: SERVER_REASON })
  await page.goto('/settings/server')
  const card = page.getByTestId('wave-server-error')
  await expect(card.locator('p')).toHaveText(SERVER_REASON)
  const look = await errorLook(card)
  await page.unroute(SERVER_STATUS_ROUTE)
  return look
}

/** The section error under the kept header: the exact reason and one Try Again. */
async function expectSectionErrorUnderHeader(scope: Locator, card: Locator, section: Section, reason: string): Promise<void> {
  await expect(card).toHaveAttribute('role', 'alert')
  await expect(card.locator('p')).toHaveText(reason, { useInnerText: true })
  await expect(card.getByRole('button')).toHaveCount(1)
  await expect(card.getByRole('button', { name: 'Try Again', exact: true })).toBeVisible()
  const subtitle = scope.locator('p').filter({ hasText: section.subtitle! }).first()
  const subtitleBox = await boxOf(subtitle)
  expect((await boxOf(card)).y, 'the section error sits under the header').toBeGreaterThan(
    subtitleBox.y + subtitleBox.height,
  )
}

test.describe('V-SETTINGS-SECTION-STATES: Settings section titles and failed list loads', () => {
  for (const section of SECTIONS) {
    test(`SETTINGS-18: ${section.name} uses the shared section header`, async ({ page }) => {
      const shared = await sharedHeaderLook(page)
      await page.goto(section.url)
      const scope = page.getByTestId(section.scope)
      const title = titleIn(scope, section.title)
      await expect(title).toBeVisible()

      expect(await headerLook(title), `${section.name} title looks like the shared header`).toEqual(shared)
      await expectHeaderParts(scope, section)
    })
  }

  test('SETTINGS-18, LIST-5: a failed Environments read keeps the header over the shared section error', async ({
    page,
  }) => {
    const section = SECTIONS[0]
    const sharedError = await sharedErrorLook(page)
    let failing = true
    await failApiRoute(page, ENVIRONMENTS_LIST_ROUTE, () => (failing ? { detail: ENVIRONMENTS_REASON } : null))
    await page.goto(section.url)
    const scope = page.getByTestId(section.scope)
    const card = page.getByTestId('environments-error')
    await expect(card).toContainText(ENVIRONMENTS_REASON)
    await expect(titleIn(scope, section.title)).toBeVisible()

    expect(await errorLook(card), 'the Environments error looks like the shared section error').toEqual(sharedError)
    await expectSectionErrorUnderHeader(scope, card, section, ENVIRONMENTS_REASON)
    await expectHeaderParts(scope, section)

    failing = false
    await card.getByRole('button', { name: 'Try Again', exact: true }).click()
    await expect(card).toHaveCount(0)
    await expect(titleIn(scope, section.title)).toBeVisible()
  })

  test('SETTINGS-18, LIST-5: a failed System Variables read keeps the header over the shared section error', async ({
    page,
  }) => {
    const section = SECTIONS[1]
    const sharedError = await sharedErrorLook(page)
    let failing = true
    await failApiRoute(page, SYSTEM_VARIABLES_ROUTE, () => (failing ? { detail: VARIABLES_REASON } : null))
    await page.goto(section.url)
    const scope = page.getByTestId(section.scope)
    const card = page.getByTestId('system-variables-error')
    await expect(card).toContainText(VARIABLES_REASON)

    await expect(titleIn(scope, section.title), 'the title stays over a failed read').toBeVisible()
    await expect(scope.locator('p').filter({ hasText: section.subtitle! }).first()).toBeVisible()
    await expect(scope.getByRole('button', { name: 'Import', exact: true })).toBeVisible()
    expect(await errorLook(card), 'the System Variables error looks like the shared section error').toEqual(sharedError)
    await expectSectionErrorUnderHeader(scope, card, section, VARIABLES_REASON)
    await expectHeaderParts(scope, section)

    failing = false
    await card.getByRole('button', { name: 'Try Again', exact: true }).click()
    await expect(card).toHaveCount(0)
    await expect(titleIn(scope, section.title)).toBeVisible()
  })
})
