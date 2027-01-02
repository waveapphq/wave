// The lint of the E2E code: an expect that runs only sometimes can hide a failure, and a fixed sleep makes a test slow and flaky.

import playwright from 'eslint-plugin-playwright'
import tseslint from 'typescript-eslint'

const SLEEP_MESSAGE =
  'Wait for the result (expect.poll, expect(...).toPass, a locator or a request wait), never a fixed sleep.'

// A Promise whose executor only starts a setTimeout: `new Promise((r) => setTimeout(r, ms))`.
const EXECUTOR = ':matches(ArrowFunctionExpression, FunctionExpression)'
const SET_TIMEOUT = "CallExpression[callee.name='setTimeout']"
const sleepSelectors = [
  `NewExpression[callee.name='Promise'] > ${EXECUTOR} > ${SET_TIMEOUT}.body`,
  `NewExpression[callee.name='Promise'] > ${EXECUTOR} > BlockStatement.body[body.length=1] > ExpressionStatement > ${SET_TIMEOUT}.expression`,
]

export default [
  { ignores: ['node_modules/', 'playwright-artifacts/', 'playwright-report/', 'test-results/'] },
  {
    files: ['**/*.ts'],
    languageOptions: { parser: tseslint.parser },
    linterOptions: { noInlineConfig: true },
    plugins: { playwright },
    rules: { 'playwright/no-conditional-expect': 'error' },
  },
  {
    files: ['**/*.ts'],
    // The stack services and the simulators are servers, not tests, and may sleep.
    ignores: ['services/**', 'simulators/**'],
    rules: {
      'playwright/no-wait-for-timeout': 'error',
      'no-restricted-syntax': [
        'error',
        ...sleepSelectors.map((selector) => ({ selector, message: SLEEP_MESSAGE })),
      ],
    },
  },
]
