/** V-MCP-GET-RECIPE-GUIDE-FUNCTIONAL: the served guide says how a parser's query outputs are captured and what a wait_until that gives up does (REQ-5.2.7.3, REQ-5.2.7.7, REQ-3.5.4.3). */

import { test, expect } from '../../../helpers/playwright-fixtures'
import { ensureEnvironment } from '../../../helpers/config'
import { enableMcpUntilRestart, recipeData, resetMcpSettings } from '../../../helpers/mcp'
import { resetOwnership } from '../../../helpers/ownership'
import { MCP_PORT, rows, tool } from './recipe-tool-helpers'

const PARSER_TEXT =
  "The JSON Parser and the XML Parser declare outputs through `queries` while `output_mode` is " +
  '`individual`: each query name is an output, typed by its `query_output_types` entry, or string when ' +
  'that entry is unset or the query is an expression, and `results` is not an output then. Capture a ' +
  'query only into the variable of the same name, as `<query>: <query>`. In `combined` mode, capture ' +
  '`results`.'

const EXAMPLE = '13-json-parser-individual'

const WAIT_SETTING_LINE = "    fail_current_scope: false    # optional; default true, see 'Rules worth knowing'"

const WAIT_RULE =
  '- A `wait_until` that gives up fails the block: the flow stops there, a surrounding `try` catches it, ' +
  'otherwise the function or test it runs in ends failed. Set `fail_current_scope: false` to make giving up ' +
  'only log a warning and paint the block amber, so the flow continues past it. Its `retry` steps run'

/** Markdown wraps its lines anywhere; the words are compared with every run of white space as one. */
const flat = (text: string): string => text.replace(/\s+/g, ' ').trim()

test.describe('V-MCP-GET-RECIPE-GUIDE-FUNCTIONAL: the guide teaches the parser query outputs', () => {
  test.beforeEach(async ({ page, request }) => {
    await resetOwnership(request)
    await ensureEnvironment(request)
    await enableMcpUntilRestart(page, MCP_PORT)
  })

  test.afterEach(async ({ page, request }) => {
    await resetOwnership(request)
    await resetMcpSettings(page)
  })

  test('the parser paragraph and example 13 are served, and the example validates clean', async () => {
    const answer = tool('get_recipe_guide', {})
    const guide = flat(String(answer.guide))
    const examples = answer.examples as Array<{ name: string; description: string; recipe: string }>

    await test.step('1. the declared-outputs paragraph holds the parser text', () => {
      expect(guide).toContain(PARSER_TEXT)
      const paragraphs = String(answer.guide).split(/\n\s*\n/).map(flat)
      const declared = paragraphs.find((paragraph) => paragraph.includes('declares_outputs: true'))
      expect(declared, 'the declared-outputs paragraph is served').toBeTruthy()
      expect(declared).toContain('`script_variables`')
      const parserParagraph = paragraphs.find((paragraph) => paragraph.includes(PARSER_TEXT)) ?? ''
      expect(
        `${declared} ${parserParagraph}`,
        'the declared-outputs text points at the parser example',
      ).toContain(`\`${EXAMPLE}\``)
    })

    await test.step('2. example 13 is listed, parses a literal document in Individual mode, and validates clean', () => {
      const example = examples.find((item) => item.name === EXAMPLE)
      expect(example, `examples: ${examples.map((item) => item.name).join(', ')}`).toBeTruthy()
      expect(String(example?.description).trim().length, 'the example describes itself').toBeGreaterThan(0)

      const doc = recipeData(String(example?.recipe))
      const parser = (doc.flow as Array<Record<string, any>>).find((step) => step.block === 'json-parser')
      expect(parser, 'the example holds a JSON Parser step').toBeTruthy()
      expect(parser?.settings.output_mode).toBe('individual')
      expect(typeof parser?.settings.json_content, 'the document is a literal').toBe('string')
      expect(Object.keys(parser?.settings.queries ?? {}).sort()).toEqual(['order_id', 'status'])
      expect(parser?.settings.query_output_types).toEqual({ order_id: 'integer', status: 'string' })
      expect(parser?.capture).toEqual({ order_id: 'order_id', status: 'status' })

      const verdict = tool('validate_recipe', { recipe: String(example?.recipe) })
      expect(rows(verdict)).toEqual([])
      expect(verdict.valid, JSON.stringify(verdict)).toBe(true)
    })
  })

  test('the wait_until example and rule say giving up fails the block unless fail_current_scope is false', async () => {
    const answer = tool('get_recipe_guide', {})
    const lines = String(answer.guide).split('\n')
    expect(lines, 'the wait_until example names the default true').toContain(WAIT_SETTING_LINE)
    expect(flat(String(answer.guide))).toContain(WAIT_RULE)
    expect(flat(String(answer.guide)), 'the old rule is gone').not.toContain(
      'A `wait_until` that gives up logs a warning',
    )
  })
})
