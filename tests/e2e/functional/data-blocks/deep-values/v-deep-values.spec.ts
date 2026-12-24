/** V-DEEP-VALUES: a value 900 levels deep passes through a Block, a variable and the DEBUG lines of the run (REQ-3.7.2.5). */

import { test, expect } from '../../../helpers/playwright-fixtures'
import { closeApiSockets, finishApiRun, startApiRun } from '../../../helpers/api-run'
import { seedChain, seedName } from '../../../helpers/console-seed'
import { cleanUp, logBlock, pluginBlock } from '../../../helpers/fn-block'
import { BACKEND_URL } from '../../../helpers/config'

const DEPTH = 900
const PARSER = 'deep-parser'
const DONE = 'deep-values-done'

const tests: string[] = []

test.afterEach(() => {
  closeApiSockets()
})

test.afterAll(async ({ request }) => {
  await cleanUp(request, tests)
})

/** How many lists stand inside each other, and what the innermost holds. */
function unwrap(value: unknown): { levels: number; core: unknown } {
  let levels = 0
  let core = value
  while (Array.isArray(core) && core.length === 1) {
    levels += 1
    core = core[0]
  }
  return { levels, core }
}

test('the JSON Parser reads 900 nested lists, the variable holds them whole, and both lines are written', async ({
  page,
  request,
}) => {
  const json = `${'['.repeat(DEPTH)}"core"${']'.repeat(DEPTH)}`
  const testId = await seedChain(
    request,
    seedName('deep values'),
    [
      pluginBlock(PARSER, PARSER, 'json-parser', 'data', {
        values: { json_content: json, queries: { all: '$' }, output_mode: 'combined' },
        outputBindings: { results: 'deep' },
      }),
      logBlock('deep-done', 'deep-done', `'${DONE}'`),
    ],
    { deep: { type: 'map', value: {} } },
  )
  tests.push(testId)

  const run = await startApiRun(page, 'deep-values', testId)
  const { verdict, entries } = await finishApiRun('deep-values', run, { timeoutMs: 60_000, bookend: DONE, nodeIds: [PARSER] })
  expect(verdict).toBe('passed')
  const lines = entries.filter((entry) => entry.source.endsWith(PARSER)).map((entry) => entry.message)
  for (const kind of ['Inputs: ', 'Outputs: ']) {
    const line = lines.find((message) => message.startsWith(kind))
    expect(line, `the ${kind.trim()} line is there`).toBeTruthy()
    expect(line, 'and shows the nesting').toContain('['.repeat(200))
  }

  const response = await request.get(`${BACKEND_URL}/workbench/${run.sessionId}/variables`)
  expect(response.ok(), `GET variables: ${response.status()}`).toBeTruthy()
  const body = await response.json()
  const variables = (body.data?.variables ?? body.data ?? body) as Record<string, { value: { all: unknown } }>
  const all = variables.deep.value.all as { value?: unknown }
  expect(unwrap(Array.isArray(all) ? all : all.value)).toEqual({ levels: DEPTH, core: 'core' })
})
