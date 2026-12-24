/** V-CONSOLE-END-ORDER: the last lines of a run stand in the order WAVE wrote them (REQ-3.4.2.7). */

import { test, expect } from '../../../helpers/playwright-fixtures'
import { bulkBlock, bulkLine, expectRunStatus, logLine, openReady, seedChain, seedName } from '../../../helpers/console-seed'
import { cleanUp } from '../../../helpers/fn-block'
import { clearConsoleLogs, waitForLogText } from '../../../helpers/log-reader'

const PREFIX = 'end-order-bulk'
const BULK = 150
const TAIL = ['end-order-one', 'end-order-two', 'end-order-three', 'end-order-four', 'end-order-five']
const RUNS = 3

const tests: string[] = []

test.afterAll(async ({ request }) => {
  await cleanUp(request, tests)
})

test('a burst, five Log Blocks and the closing line keep their order at the end of every run', async ({ page, request }) => {
  const name = seedName('end-order')
  const testId = await seedChain(request, name, [
    bulkBlock('end-order-lines', PREFIX, BULK),
    ...TAIL.map((message) => logLine(message, message)),
  ])
  tests.push(testId)
  await openReady(page, testId)

  const closing = `Test '${name}' completed successfully`
  const written = [...Array.from({ length: BULK }, (_, index) => bulkLine(PREFIX, index)), ...TAIL, closing]
  for (let run = 1; run <= RUNS; run += 1) {
    await test.step(`run ${run}`, async () => {
      await page.getByTestId('run-button').click()
      const texts = await waitForLogText(page, closing, 60_000)
      await expectRunStatus(page, 'passed')
      const expected = new Set(written)
      expect(texts.filter((text) => expected.has(text))).toEqual(written)
      expect(texts.at(-1), 'the closing line is the last one').toBe(closing)
      await clearConsoleLogs(page)
    })
  }
})
