// The lint of the E2E code: an expect that runs only sometimes can hide a failure.

import playwright from 'eslint-plugin-playwright'
import tseslint from 'typescript-eslint'

export default [
  { ignores: ['node_modules/', 'playwright-artifacts/', 'playwright-report/', 'test-results/'] },
  {
    files: ['**/*.ts'],
    languageOptions: { parser: tseslint.parser },
    linterOptions: { noInlineConfig: true },
    plugins: { playwright },
    rules: { 'playwright/no-conditional-expect': 'error' },
  },
]
