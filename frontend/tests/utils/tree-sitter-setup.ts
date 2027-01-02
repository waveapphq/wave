// Starts the expression parser before the tests of each file that imports this helper.
import { beforeAll } from 'vitest'
import { initializeTreeSitter } from '../../src/features/workbench/lib/tree-sitter-init'

beforeAll(async () => {
  await initializeTreeSitter()
})
