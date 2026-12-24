/** V-IMPORT-TYPO-LOG-FUNCTIONAL: a broken import file leaves none of its text in the server log (REQ-5.2.3.4, REQ-6.4.1). */

import { randomUUID } from 'node:crypto'
import { test, expect } from '../../../helpers/playwright-fixtures'
import { escapeRegExp } from '../../../helpers/log-reader'
import { removeSpawnedBackends, spawnBackend } from '../../../helpers/spawn-backend'

const FILE_NAME = 'broken-import.yaml'
const BASE64_RUN = /[A-Za-z0-9+/]{16,}={0,2}/g

/** The answer names the place of the typo and quotes the person's own line. */
function parserText(source: string, password: string): string {
  return [
    'while scanning a quoted scalar',
    `  in "${source}", line 2, column 16:`,
    `      db_password: "${password}`,
    '                   ^',
    'found unexpected end of stream',
    `  in "${source}", line 4, column 1:`,
    '    ',
    '    ^',
  ].join('\n')
}

const IMPORTS = [
  { title: 'Tests', route: '/tests/import', answer: 'Invalid YAML: ', source: '<unicode string>', logged: 'Invalid YAML' },
  {
    title: 'Tests, checked before the import',
    route: '/tests/import/validate',
    answer: 'Invalid YAML: ',
    source: '<unicode string>',
    logged: 'Invalid YAML',
  },
  {
    title: 'Blocks',
    route: '/blocks/import',
    answer: `Invalid YAML in '${FILE_NAME}': `,
    source: '<byte string>',
    logged: `Invalid YAML in '${FILE_NAME}'`,
  },
]

test.describe('V-IMPORT-TYPO-LOG-FUNCTIONAL: a file with a missing quote', () => {
  test.afterEach(async () => {
    await removeSpawnedBackends()
  })

  for (const { title, route, answer, source, logged } of IMPORTS) {
    test(`${title}: the answer quotes the line, the server log holds only its number`, async ({ request }) => {
      const backend = await spawnBackend()
      const password = `made-up-pass-${randomUUID().slice(0, 8)}`
      const response = await request.post(`${backend.baseUrl}${route}`, {
        multipart: {
          file: {
            name: FILE_NAME,
            mimeType: 'application/yaml',
            buffer: Buffer.from(`variables:\n  db_password: "${password}\n  x: [1\n`),
          },
        },
      })
      expect(response.status()).toBe(400)
      expect((await response.json()).error.message).toBe(`${answer}${parserText(source, password)}`)

      const requestId = response.headers()['x-request-id']
      const linesOfRequest = (): string[] =>
        backend.output().split('\n').filter((line) => line.includes(`[${requestId.slice(0, 8)}]`))
      await expect.poll(linesOfRequest, { message: 'the log holds the failure and the request' }).toHaveLength(2)

      const decoded = (backend.output().match(BASE64_RUN) ?? []).map((run) => Buffer.from(run, 'base64').toString('utf-8'))
      expect(decoded.filter((text) => text.includes(password)), 'the log holds the password in Base64').toEqual([])
      expect(backend.output(), 'the log holds the password').not.toContain(password)
      expect(linesOfRequest()[0]).toMatch(
        new RegExp(
          `WAVE exception for request ${requestId}: ${escapeRegExp(logged)}: could not parse file \\(line \\d+\\)$`,
        ),
      )
    })
  }
})
