/** V-FN-FLOW-SAVE-CHECKS-FUNCTIONAL: the save checks every Block of a Function flow, on every save surface (FNCFG-5, FNCFG-9, REQ-3.1.2.4, REQ-3.1.1.5). */

import { test, expect, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import { ensureEnvironment } from '../../../helpers/config'
import { openTest } from '../../../helpers/fn-seed'
import {
  alertBadge,
  cleanUp,
  createFunction,
  editModeFunctionBlock,
  functionIdsNamed,
  libraryFunction,
  localFunctionBlock,
  logBlock,
  messagesOf,
  pluginBlock,
  postFunction,
  postTest,
  sharedFunctionBlock,
  testIdsNamed,
  zzName,
  type FunctionBody,
  type PinnedFunction,
  type Rec,
  type SaveAnswer,
} from '../../../helpers/fn-block'
import { expectConsoleLine, formatEntries, recordRuns } from '../../../helpers/log-reader'
import { runToEnd, selectEnvironment } from '../../../helpers/workbench'

test.beforeEach(async ({ page }) => {
  await recordRuns(page)
})

type Surface = 'library save' | 'Local body' | 'Shared draft'
const SURFACES: readonly Surface[] = ['library save', 'Local body', 'Shared draft']
const RAN = 'zz-11541-s7-flow-ran'
const FLOW_ID = 'fn-flow'

interface Saved {
  answer: SaveAnswer
  name: string
}

test.describe('V-FN-FLOW-SAVE-CHECKS-FUNCTIONAL: save checks in a Function flow', () => {
  const testIds: string[] = []
  const functionIds: string[] = []
  const seededIds: string[] = []
  let greet: PinnedFunction
  let draftSource: PinnedFunction

  test.beforeAll(async ({ request }) => {
    await ensureEnvironment(request)
    greet = await createFunction(
      request,
      libraryFunction(zzName('greet'), {
        inputs: [{ name: 'who', type: 'string', required: true, description: '' }],
        nodes: [logBlock('greet-log', 'Greet', "'hello ' + who")],
      }),
    )
    draftSource = await createFunction(request, libraryFunction(zzName('draft-src'), { nodes: [] }))
    seededIds.push(greet.functionId, draftSource.functionId)
  })

  test.afterEach(async ({ request }) => {
    await cleanUp(request, testIds, functionIds)
  })

  test.afterAll(async ({ request }) => {
    await cleanUp(request, [], seededIds)
  })

  /** Save `body` as a Function flow on `surface`; what saves is kept for the cleanup. */
  async function saveOn(request: APIRequestContext, surface: Surface, body: FunctionBody): Promise<Saved> {
    const name = zzName('flow')
    let answer: SaveAnswer
    if (surface === 'library save') {
      answer = await postFunction(request, libraryFunction(name, body))
      if (answer.id) functionIds.push(answer.id)
    } else {
      const block =
        surface === 'Local body'
          ? localFunctionBlock(FLOW_ID, 'Flow_Fn', body)
          : editModeFunctionBlock(FLOW_ID, 'Flow_Fn', draftSource, body)
      answer = await postTest(request, { name, nodes: [block] })
      if (answer.id) testIds.push(answer.id)
    }
    return { answer, name }
  }

  /** The save was refused and nothing was stored under its name. */
  async function expectRefused(request: APIRequestContext, surface: Surface, saved: Saved): Promise<void> {
    expect(saved.answer.status, `${surface}: refused, ${JSON.stringify(saved.answer.body)}`).toBe(422)
    const stored = surface === 'library save' ? await functionIdsNamed(request, saved.name) : await testIdsNamed(request, saved.name)
    expect(stored, `${surface}: nothing is stored`).toEqual([])
  }

  function expectSaved(surface: Surface, saved: Saved): void {
    expect(saved.answer.status, `${surface}: saved, ${JSON.stringify(saved.answer.body)}`).toBe(201)
  }

  function mutedLog(disabled: boolean): Rec {
    return pluginBlock('muted-log', 'Muted Log', 'log', 'system', { values: { level: 5 }, disabled })
  }

  function mutedGreet(disabled: boolean): Rec {
    return sharedFunctionBlock('muted-greet', 'Greet_1', greet, { disabled })
  }

  test('a muted Block never blocks the save on any surface, and the stored flow runs past it', async ({ page, request }) => {
    let localTestId = ''
    for (const surface of SURFACES) {
      await test.step(`${surface}: the muted Blocks save, the same Blocks unmuted are refused`, async () => {
        const muted = await saveOn(request, surface, {
          nodes: [mutedLog(true), mutedGreet(true), logBlock('ran-log', 'Ran', `'${RAN}'`)],
        })
        expectSaved(surface, muted)
        if (surface === 'Local body') localTestId = muted.answer.id as string

        const live = await saveOn(request, surface, { nodes: [mutedLog(false), mutedGreet(false)] })
        await expectRefused(request, surface, live)
        expect(messagesOf(live.answer.findings, 'REQUIRED_PARAM_MISSING').sort()).toEqual([
          "Required parameter 'message' is missing",
          "Required parameter 'who' is missing",
        ])
        expect(messagesOf(live.answer.findings, 'INVALID_SETTING_TYPE')).toEqual([
          "Setting 'level' of block 'log' expects string, got integer",
        ])
      })
    }

    await test.step('the stored Local body opens with no badge and runs past the muted Blocks', async () => {
      await openTest(page, localTestId)
      await expect(alertBadge(page, FLOW_ID), 'the muted Blocks raise no badge').toHaveCount(0)
      await selectEnvironment(page)
      const { verdict, entries } = await runToEnd(page)
      expect(verdict, formatEntries(entries)).toBe('passed')
      expectConsoleLine(entries, 'INFO', RAN)
      expect(entries.some((entry) => entry.message.startsWith('hello ')), formatEntries(entries)).toBe(false)
    })
  })
})
