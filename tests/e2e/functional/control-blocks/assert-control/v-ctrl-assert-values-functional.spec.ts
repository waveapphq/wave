/** V-CTRL-ASSERT-VALUES-FUNCTIONAL: Assert value lines, empty-value messages and helpers that skip empty cells (REQ-3.5.1.13, REQ-3.1.3.13, REQ-3.1.3.23). */

import fs from 'fs'
import path from 'path'
import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { importValidateAndNavigate } from '../../../helpers/fixture-import'
import { formatEntries, recordRuns, type LogEntry } from '../../../helpers/log-reader'
import { runToEnd, selectEnvironment } from '../../../helpers/workbench'

const EMPTY_COMPARE = '3c811eb0-e63f-48ac-980b-ec0c78055096'
const COMPARE_EXPRESSION = "t.cell(1, 'x') > 3"
const ARITHMETIC_EXPRESSION = "t.cell(1, 'x') + 1 > 3"
const VALUES_FALSE_EXPRESSION = "a > 5 and b == 'up'"
const HELPER_EXPRESSION = 'max(a, 1) > 5'

/** The console names a Block's lines `<type> : <Block name>` (EXEC-25). */
const VALUES_FALSE_SOURCE = 'Assert : Values false'
const SOURCE_OF_EXPRESSION: Record<string, string> = {
  [VALUES_FALSE_EXPRESSION]: VALUES_FALSE_SOURCE,
  [HELPER_EXPRESSION]: 'Assert : Helper skipped',
  [COMPARE_EXPRESSION]: 'Assert : Empty compare',
  [ARITHMETIC_EXPRESSION]: 'Assert : Empty compare',
}

interface FixtureNode {
  id: string
  data: { config: { values: { assertions: Array<Record<string, unknown>> } } }
}

type ValuesFixture = Record<string, unknown> & { workflow: { nodes: FixtureNode[]; edges: unknown[] } }

function loadFixture(): ValuesFixture {
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture-values.json'), 'utf-8')) as ValuesFixture
}

/** The fixture with the last Assert reading `expression`. */
function withEmptyExpression(expression: string): ValuesFixture {
  const fixture = loadFixture()
  const assertBlock = fixture.workflow.nodes.find((node) => node.id === EMPTY_COMPARE)
  expect(assertBlock, 'the fixture holds the Empty compare Assert').toBeTruthy()
  assertBlock!.data.config.values.assertions[0].expression = expression
  return fixture
}

/** Only the Empty compare Assert, reading `expression`, right after Start. */
function onlyEmptyCompare(expression: string): ValuesFixture {
  const fixture = withEmptyExpression(expression)
  fixture.workflow.nodes = fixture.workflow.nodes.filter((node) => node.id === EMPTY_COMPARE)
  fixture.workflow.edges = [{ id: 'e-start', source: 'start-node', target: EMPTY_COMPARE, type: 'default' }]
  return fixture
}

async function runFixture(page: Page, fixture: ValuesFixture): Promise<LogEntry[]> {
  await importValidateAndNavigate(page, fixture, { rejectRepairs: true })
  await selectEnvironment(page)
  const { verdict, entries } = await runToEnd(page)
  expect(verdict, `the Empty compare Assert ends the run failed.\n${formatEntries(entries)}`).toBe('failed')
  return entries
}

/** The index of the first entry at `level` from `source` with exactly `message`, after `from`. */
function lineAt(entries: readonly LogEntry[], level: string, source: string, message: string, from = 0): number {
  const index = entries.findIndex(
    (entry, at) => at >= from && entry.level === level && entry.source === source && entry.message === message,
  )
  expect(index, `[${level}] ${source}: ${message}\n${formatEntries(entries)}`).toBeGreaterThanOrEqual(0)
  return index
}

/** The expression line and the value lines right under it, in order; the console shows each line trimmed. */
function expectValueLines(
  entries: readonly LogEntry[],
  level: string,
  expression: string,
  values: readonly (string | RegExp)[],
): number {
  const source = SOURCE_OF_EXPRESSION[expression]
  const at = lineAt(entries, level, source, `- Expression: ${expression}`)
  const under = entries.slice(at + 1, at + 1 + values.length)
  expect(under.map((entry) => entry.level), formatEntries(entries)).toEqual(values.map(() => level))
  expect(under.map((entry) => entry.source), formatEntries(entries)).toEqual(values.map(() => source))
  values.forEach((value, index) => {
    if (typeof value === 'string') expect(under[index].message, formatEntries(entries)).toBe(value)
    else expect(under[index].message, formatEntries(entries)).toMatch(value)
  })
  return at
}

test.beforeEach(async ({ page }) => {
  await recordRuns(page)
})

test.describe('V-CTRL-ASSERT-VALUES-FUNCTIONAL: the values an Assert read', () => {
  test('a false expression prints its values, helpers skip empty cells, an empty compare prints its values and the plain message', async ({
    page,
  }) => {
    const entries = await runFixture(page, withEmptyExpression(COMPARE_EXPRESSION))

    await test.step('Values false: the summary, the expression, then a and b in their print form', () => {
      const summary = lineAt(entries, 'WARN', VALUES_FALSE_SOURCE, 'Assertion failed: 1 of 1 assertions failed')
      const at = expectValueLines(entries, 'WARN', VALUES_FALSE_EXPRESSION, ['a: 3', "b: 'down'"])
      expect(at, 'the expression line follows its summary').toBe(summary + 1)
    })

    await test.step('Helper skipped: max is a helper, so only a prints', () => {
      const at = expectValueLines(entries, 'WARN', HELPER_EXPRESSION, ['a: 3'])
      expect(entries[at + 2]?.message ?? '', 'no value line names the helper').not.toMatch(/^max:/)
      expect(entries.filter((entry) => entry.message.startsWith('max:')), formatEntries(entries)).toEqual([])
    })

    await test.step('max, min, sum and avg skip the empty cell; nothing left gives empty and sum 0', () => {
      expect(
        entries.some((entry) => entry.message === 'after-helpers'),
        `every helper Assert passed and the run reached the Log after them.\n${formatEntries(entries)}`,
      ).toBe(true)
    })

    await test.step('Empty compare: ERROR expression and value lines, then the plain message, no summary', () => {
      const at = expectValueLines(entries, 'ERROR', COMPARE_EXPRESSION, [/^t: /])
      const failed = lineAt(
        entries,
        'ERROR',
        'SYSTEM',
        `Block 'Empty compare' failed: A value is empty (null), so '>' cannot compare it: ${COMPARE_EXPRESSION}`,
      )
      expect(failed, 'the Block failed line comes after the value lines').toBeGreaterThan(at + 1)
      expect(
        entries.filter((entry) => entry.message === 'Assertion failed: 1 of 1 assertions failed'),
        'only Values false and Helper skipped print a summary',
      ).toHaveLength(2)
      expect(entries.some((entry) => entry.message.includes('A value is null')), formatEntries(entries)).toBe(false)
    })
  })

  test('an empty value in arithmetic stops the Assert with the plain message and the values it read', async ({ page }) => {
    const entries = await runFixture(page, onlyEmptyCompare(ARITHMETIC_EXPRESSION))
    const at = expectValueLines(entries, 'ERROR', ARITHMETIC_EXPRESSION, [/^t: /])
    const failed = lineAt(
      entries,
      'ERROR',
      'SYSTEM',
      `Block 'Empty compare' failed: A value is empty (null), so '+' cannot use it: ${ARITHMETIC_EXPRESSION}`,
    )
    expect(failed, 'the Block failed line comes after the value lines').toBeGreaterThan(at + 1)
  })
})
