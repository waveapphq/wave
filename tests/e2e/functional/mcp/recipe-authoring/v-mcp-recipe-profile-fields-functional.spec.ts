/** V-MCP-RECIPE-PROFILE-FIELDS-FUNCTIONAL: the profile fields a recipe binds are stored with name and type, so the Workbench suggests them by name (REQ-5.2.7.6). */

import { test, expect, type APIRequestContext, type Page } from '../../../helpers/playwright-fixtures'
import { openTest } from '../../../helpers/fn-seed'
import { fieldCode, openBlockWindow } from '../../../helpers/fn-block'
import { enableMcpUntilRestart, recipeData, resetMcpSettings } from '../../../helpers/mcp'
import { profileToken, removeSeeded, seedProfile } from '../../../helpers/profiles'
import { MCP_PORT, createFromRecipe, freeSlot, storedTestDoc, tool, type Doc } from './recipe-tool-helpers'

const ALIAS = 'cred'
const USERNAME = { name: 'username', type: 'string' }
const PASSWORD = { name: 'password', type: 'string' }

const seeded = { tests: [] as string[], profiles: [] as string[] }

test.beforeEach(async ({ page, request }) => {
  await enableMcpUntilRestart(page, MCP_PORT)
  await freeSlot(page, request)
})

test.afterEach(async ({ page, request }) => {
  await freeSlot(page, request)
  await resetMcpSettings(page)
  await removeSeeded(request, seeded)
})

const recipe = (name: string, profile: string, fields: string[]): string =>
  JSON.stringify({
    test: { name },
    flow: [{ block: 'log', label: 'Bound', settings: { message: { expr: "'plain'" } }, profiles: [{ profile, alias: ALIAS, fields }] }],
  })

/** The one Block's stored binding and its id. */
async function stored(request: APIRequestContext, testId: string): Promise<{ blockId: string; binding: Doc }> {
  const nodes = (await storedTestDoc(request, testId)).workflow.nodes as Doc[]
  expect(nodes).toHaveLength(1)
  expect(nodes[0].data.config.profileBindings).toHaveLength(1)
  return { blockId: String(nodes[0].id), binding: nodes[0].data.config.profileBindings[0] as Doc }
}

/** The bindings a readback of the Test writes, which a new Test can be made from again. */
function readback(testId: string): unknown {
  const answer = tool('get_test_recipe', { test_ref: testId })
  return (recipeData(String(answer.recipe)).flow as Doc[])[0].profiles
}

/** The names the Block's message offers as an expression once the alias and a dot are typed. */
async function suggestions(page: Page, testId: string, blockId: string): Promise<string[]> {
  await openTest(page, testId)
  const sheet = await openBlockWindow(page, blockId)
  const code = fieldCode(sheet, 'message')
  await expect(code).toBeVisible()
  await code.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Delete')
  await page.keyboard.insertText(`${ALIAS}.`)
  await expect(code).toHaveText(`${ALIAS}.`)
  await page.keyboard.press('Control+Space')
  const list = page.locator('.cm-tooltip-autocomplete')
  await expect(list).toBeVisible({ timeout: 5_000 })
  return list.locator('.cm-completionLabel').allTextContents()
}

test('a created and an amended Test store the bound fields with name and type and suggest them; the readback stays the same', async ({
  page,
  request,
}) => {
  const token = profileToken()
  const profileName = `Recipe Fields ${token}`
  const profile = await seedProfile(request, { name: profileName, type: 'custom', config: { username: 'wave', password: 'pw' } })
  seeded.profiles.push(profile.id)
  const testName = `Recipe Bound Fields ${token}`

  let testId = ''
  await test.step('create', async () => {
    testId = createFromRecipe(recipe(testName, profileName, ['username']))
    seeded.tests.push(testId)
    const { blockId, binding } = await stored(request, testId)
    expect(binding.fields).toEqual([USERNAME])
    expect(binding).toMatchObject({ profileId: profile.id, profileName, alias: ALIAS })
    expect(readback(testId)).toEqual([{ profile: profileName, alias: ALIAS, fields: ['username'] }])
    const names = await suggestions(page, testId, blockId)
    expect(names).toContain(`${ALIAS}.username`)
    expect(names.filter((name) => name.includes('undefined'))).toEqual([])
  })
  await test.step('amend', async () => {
    await freeSlot(page, request)
    const amended = tool('amend_test_from_recipe', { test_ref: testId, recipe: recipe(testName, profileName, ['username', 'password']) })
    expect(amended.amended, JSON.stringify(amended)).toBe(true)
    const { blockId, binding } = await stored(request, testId)
    expect(binding.fields).toEqual([USERNAME, PASSWORD])
    expect(readback(testId)).toEqual([{ profile: profileName, alias: ALIAS, fields: ['username', 'password'] }])
    const names = await suggestions(page, testId, blockId)
    expect(names).toEqual(expect.arrayContaining([`${ALIAS}.username`, `${ALIAS}.password`]))
  })
})
