/** Drives the list a Suite page (its Tests) and a Regression page (its Suites) edit: edit mode, the add window, exclude and save. */

import { expect, type APIRequestContext, type Locator, type Page } from './playwright-fixtures'
import { BACKEND_URL } from './config'
import { rowOf } from './list-page'

export interface MemberPage {
  what: 'Suite' | 'Regression'
  route: 'suites' | 'regressions'
  /** The field of the stored entity that holds the list. */
  field: 'tests' | 'suites'
  page: string
  edit: string
  add: string
  save: string
  exclude: string
  picker: string
  pickerRow: string
}

export const SUITE_PAGE: MemberPage = {
  what: 'Suite',
  route: 'suites',
  field: 'tests',
  page: 'suite-detail-page',
  edit: 'edit-tests-btn',
  add: 'add-tests-button',
  save: 'save-tests-btn',
  exclude: 'test-exclude-btn',
  picker: 'test-picker',
  pickerRow: 'test-picker-test-row',
}

export const REGRESSION_PAGE: MemberPage = {
  what: 'Regression',
  route: 'regressions',
  field: 'suites',
  page: 'regression-detail-page',
  edit: 'edit-suites-btn',
  add: 'add-suites-btn',
  save: 'save-suites-btn',
  exclude: 'suite-exclude-btn',
  picker: 'suite-picker',
  pickerRow: 'suite-picker-suite-row',
}

/** Turn on edit mode of the list on the page. */
export async function editMembers(page: Page, on: MemberPage): Promise<void> {
  await page.getByTestId(on.edit).click()
  await expect(page.getByTestId(on.save)).toBeVisible()
}

/** Take one member out of the list being edited. */
export async function excludeMember(page: Page, on: MemberPage, id: string): Promise<void> {
  await rowOf(page, id).getByTestId(on.exclude).click()
  await expect(rowOf(page, id)).toHaveCount(0)
}

/** Open the window that adds members, narrowed to a search. */
export async function openMemberPicker(page: Page, on: MemberPage, search: string): Promise<Locator> {
  await page.getByTestId(on.add).click()
  const picker = page.getByTestId(`${on.picker}-modal`)
  await expect(picker).toBeVisible()
  await picker.getByTestId(`${on.picker}-search`).locator('input').fill(search)
  return picker
}

/** Add members to the list being edited by name. */
export async function addMembers(page: Page, on: MemberPage, members: Array<{ id: string; name: string }>): Promise<void> {
  for (const member of members) {
    const picker = await openMemberPicker(page, on, member.name)
    await picker.getByTestId(on.pickerRow).filter({ hasText: member.name }).click()
    await picker.getByTestId(`${on.picker}-add-btn`).click()
    await expect(picker).toBeHidden()
    await expect(rowOf(page, member.id)).toBeVisible()
  }
}

/** The ids the server holds in the list of one Suite or Regression. */
export async function storedMembers(request: APIRequestContext, on: MemberPage, id: string): Promise<string[]> {
  const resp = await request.get(`${BACKEND_URL}/${on.route}/${id}`)
  expect(resp.ok(), `GET /${on.route}/${id}: ${resp.status()}`).toBeTruthy()
  return ((await resp.json()).data[on.field] ?? []) as string[]
}
