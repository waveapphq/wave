// @vitest-environment node
/**
 * Tests for tree-sitter WASM initialization module.
 *
 * Requirements under test:
 * - WASM Loader: Lazy initialization of tree-sitter runtime and Python grammar
 * - Parser caching after first load
 * - Error handling when WASM fails to load
 */

import '../../../utils/tree-sitter-setup'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { describe, it, expect, vi, afterEach } from 'vitest'
import Parser from 'web-tree-sitter'
import { fastestRunMs } from '../../../utils/fastest-run'

import {
  initializeTreeSitter,
  getParser,
  isInitialized,
  resetParser,
  TreeSitterError,
  type TreeSitterParser,
} from '@/features/workbench/lib/tree-sitter-init'

// CPU time, not wall time: a busy runner stretches wall time but not the work done
const COLD_START_SCRIPT = `
const { initializeTreeSitter } = await import('./src/features/workbench/lib/tree-sitter-init.ts')
const start = process.cpuUsage()
const parser = await initializeTreeSitter()
parser.parse('sorted(items, key=lambda x: x.name)')
const used = process.cpuUsage(start)
process.stdout.write(String((used.user + used.system) / 1000))
`

type LocateFile = { locateFile(name: string): string }

const ok = () => Promise.resolve()

/** A fresh copy of the module over a fake parser, so what it does to the parser can be counted. */
async function loadWith(
  init: (options?: LocateFile) => Promise<unknown>,
  load: (path: string) => Promise<unknown>,
  setLanguage: () => void = () => {},
) {
  const deleted = vi.fn()
  class FakeParser {
    static init = init
    static Language = { load }
    delete = deleted
    setLanguage = setLanguage
  }
  vi.resetModules()
  vi.doMock('web-tree-sitter', () => ({ default: FakeParser }))
  return { deleted, mod: await import('@/features/workbench/lib/tree-sitter-init') }
}

// Use describe.sequential to prevent race conditions with parallel tests.
// These tests reset the parser state the other tests of this file share.
describe.sequential('Tree-sitter Initialization', () => {
  // Tests that need a fresh parser state should call resetParser() and initializeTreeSitter()
  // within the test itself, ensuring they leave the parser initialized when done.

  afterEach(async () => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.doUnmock('web-tree-sitter')
    vi.resetModules()
    resetParser()
    await initializeTreeSitter()
  })

  describe('initializeTreeSitter', () => {
    it('initializes tree-sitter successfully on first call', async () => {
      const parser = await initializeTreeSitter()

      expect(parser).toBeDefined()
      expect(isInitialized()).toBe(true)
    })

    it('returns cached parser on subsequent calls (lazy loading)', async () => {
      const parser1 = await initializeTreeSitter()
      const parser2 = await initializeTreeSitter()

      // Should be the exact same instance
      expect(parser1).toBe(parser2)
    })

    it('two starts at once load the parser once and give the same parser', async () => {
      resetParser()
      expect(getParser()).toBeNull()
      const load = vi.spyOn(Parser.Language, 'load')

      const [first, second] = await Promise.all([initializeTreeSitter(), initializeTreeSitter()])

      expect(load).toHaveBeenCalledTimes(1)
      expect(second).toBe(first)
      expect(getParser()).toBe(first)
    })

    it('does not re-load WASM on subsequent calls', async () => {
      await initializeTreeSitter()

      // Per design doc: subsequent validations < 10ms
      expect(await fastestRunMs(() => initializeTreeSitter())).toBeLessThan(10)
    })

    it('a grammar that fails to load leaves no parser and can be started again', async () => {
      resetParser()
      vi.spyOn(Parser.Language, 'load').mockRejectedValueOnce(new Error('HTTP 404'))
      await expect(initializeTreeSitter()).rejects.toThrow(
        new TreeSitterError('Tree-sitter failed to load: HTTP 404'),
      )
      expect(isInitialized()).toBe(false)
      expect(getParser()).toBeNull()
      await expect(initializeTreeSitter()).resolves.toHaveProperty('parse')
      expect(isInitialized()).toBe(true)
    })

    it('in a browser loads the runtime and the grammar from /wasm', async () => {
      resetParser()
      vi.stubEnv('VITEST', '')
      vi.stubGlobal('window', { location: { protocol: 'https:' } })
      const located: string[] = []
      vi.spyOn(Parser, 'init').mockImplementationOnce((options) => {
        located.push((options as unknown as LocateFile).locateFile('tree-sitter.wasm'))
        return Promise.resolve()
      })
      const loadFile = Parser.Language.load.bind(Parser.Language)
      const load = vi
        .spyOn(Parser.Language, 'load')
        .mockImplementationOnce(() => loadFile('./public/wasm/tree-sitter-python.wasm'))
      await initializeTreeSitter()
      expect(located).toEqual(['/wasm/tree-sitter.wasm'])
      expect(load.mock.calls).toEqual([['/wasm/tree-sitter-python.wasm']])
    })

    it.each([
      ['Error', ok, () => Promise.reject(new Error('HTTP 404')), 'HTTP 404', 1],
      ['plain value', ok, () => Promise.reject('offline'), 'offline', 1],
      ['runtime', () => Promise.reject(new Error('no runtime')), ok, 'no runtime', 0],
    ])('a failed load cleans up and says why: %s', async (_name, init, load, reason, deletes) => {
      const { deleted, mod } = await loadWith(init, load)
      const error: unknown = await mod.initializeTreeSitter().catch((e: unknown) => e)
      expect(error).toBeInstanceOf(mod.TreeSitterError)
      expect((error as Error).message).toBe(`Tree-sitter failed to load: ${reason}`)
      expect(mod.isInitialized()).toBe(false)
      expect(mod.getParser()).toBeNull()
      expect(deleted).toHaveBeenCalledTimes(deletes)
      // The parser is let go, so a reset finds nothing left to delete.
      mod.resetParser()
      expect(deleted).toHaveBeenCalledTimes(deletes)
    })
  })

  describe('getParser', () => {
    it('returns null before initialization', async () => {
      // Reset and test, then restore
      resetParser()
      try {
        expect(getParser()).toBeNull()
      } finally {
        await initializeTreeSitter()
      }
    })

    it('returns parser after initialization', async () => {
      await initializeTreeSitter()
      const parser = getParser()

      expect(parser).not.toBeNull()
      expect(parser).toHaveProperty('parse')
    })
  })

  describe('isInitialized', () => {
    it('returns false before initialization', async () => {
      resetParser()
      try {
        expect(isInitialized()).toBe(false)
      } finally {
        await initializeTreeSitter()
      }
    })

    it('returns true after successful initialization', async () => {
      await initializeTreeSitter()
      expect(isInitialized()).toBe(true)
    })

    it('returns false after reset', async () => {
      await initializeTreeSitter()
      expect(isInitialized()).toBe(true)

      resetParser()
      try {
        expect(isInitialized()).toBe(false)
      } finally {
        await initializeTreeSitter()
      }
    })
  })

  describe('resetParser', () => {
    it('clears the cached parser', async () => {
      await initializeTreeSitter()
      const parser1 = getParser()

      resetParser()
      try {
        expect(getParser()).toBeNull()

        await initializeTreeSitter()
        const parser2 = getParser()

        // After reset and re-init, should be a different instance
        expect(parser2).not.toBe(parser1)
      } finally {
        // Ensure parser is initialized for other tests
        if (!isInitialized()) {
          await initializeTreeSitter()
        }
      }
    })
  })

  describe('TreeSitterParser interface', () => {
    let parser: TreeSitterParser

    beforeEach(async () => {
      parser = await initializeTreeSitter()
    })

    it.each([
      ['a simple expression', 'x + y'],
      ['a method chain', 'name.strip().upper()'],
      ['a list comprehension', '[x * x for x in range(5)]'],
      ['a lambda expression', 'lambda x: x * 2'],
      ['nested comprehensions', '[y for x in matrix for y in x]'],
    ])('can parse %s', (_name, source) => {
      const tree = parser.parse(source)

      expect(tree).toBeDefined()
      expect(tree.rootNode).toBeDefined()
    })

    it('can parse a function call', () => {
      const tree = parser.parse('len(items)')

      expect(tree).toBeDefined()
      expect(tree.rootNode.type).toBe('module')
    })

    it('provides syntax error information for invalid input', () => {
      const tree = parser.parse('x +')

      expect(tree).toBeDefined()
      // Tree-sitter does error recovery - it should still produce a tree
      // but with ERROR nodes. hasError is a property, not a method.
      expect(tree.rootNode.hasError).toBe(true)
    })

    it('provides position information for nodes', () => {
      const tree = parser.parse('x + y')
      const rootNode = tree.rootNode

      expect(rootNode.startIndex).toBeDefined()
      expect(rootNode.endIndex).toBeDefined()
      expect(typeof rootNode.startIndex).toBe('number')
      expect(typeof rootNode.endIndex).toBe('number')
    })

    it('can traverse child nodes', () => {
      const tree = parser.parse('a + b')
      const rootNode = tree.rootNode

      expect(rootNode.childCount).toBeGreaterThan(0)
      expect(rootNode.children).toBeDefined()
      expect(rootNode.children.length).toBeGreaterThan(0)
    })
  })

  describe('Performance characteristics', () => {
    // Per design:
    // - First validation (cold start) < 100ms including WASM load
    // - Subsequent validations < 10ms
    // - Parse latency (typical expression) < 5ms

    it('first validation from a cold start completes within 100ms of CPU time', async () => {
      // A fresh process, because tree-sitter-setup.ts already started the parser in this one
      const { stdout } = await promisify(execFile)(process.execPath, [
        '--experimental-strip-types',
        '--no-warnings',
        '--input-type=module',
        '-e',
        COLD_START_SCRIPT,
      ])
      const cpuMs = Number(stdout)

      expect(cpuMs).toBeGreaterThan(0)
      expect(cpuMs).toBeLessThan(100)
    })

    it('parses typical expressions in under 5ms', async () => {
      const parser = await initializeTreeSitter()

      const expressions = [
        'x + y',
        'len(items)',
        'name.strip().upper()',
        '[x * x for x in range(10)]',
        'sorted(items, key=lambda x: x.name)',
      ]

      for (const expr of expressions) {
        expect(await fastestRunMs(() => parser.parse(expr)), expr).toBeLessThan(5)
      }
    })
  })
})

describe('Tree-sitter AST Node Types', () => {
  // These tests verify that we can correctly identify AST node types
  // needed for expression validation

  let parser: TreeSitterParser

  beforeEach(async () => {
    parser = await initializeTreeSitter()
  })

  afterEach(() => {
    resetParser()
  })

  describe('identifier nodes', () => {
    it('identifies simple variable names', () => {
      const tree = parser.parse('username')
      const exprStatement = tree.rootNode.firstChild
      const identifier = exprStatement?.firstChild

      expect(identifier?.type).toBe('identifier')
      expect(identifier?.text).toBe('username')
    })
  })

  describe('call expression nodes', () => {
    it('identifies function calls', () => {
      const tree = parser.parse('len(items)')
      const exprStatement = tree.rootNode.firstChild
      const call = exprStatement?.firstChild

      expect(call?.type).toBe('call')
    })

    it('extracts function name from call', () => {
      const tree = parser.parse('len(items)')
      const exprStatement = tree.rootNode.firstChild
      const call = exprStatement?.firstChild
      const funcNode = call?.childForFieldName('function')

      expect(funcNode?.type).toBe('identifier')
      expect(funcNode?.text).toBe('len')
    })

    it('extracts arguments from call', () => {
      const tree = parser.parse('len(items)')
      const exprStatement = tree.rootNode.firstChild
      const call = exprStatement?.firstChild
      const argsNode = call?.childForFieldName('arguments')

      expect(argsNode?.type).toBe('argument_list')
    })
  })

  describe('attribute nodes', () => {
    it('identifies method calls', () => {
      const tree = parser.parse('name.upper()')
      const exprStatement = tree.rootNode.firstChild
      const call = exprStatement?.firstChild
      const attribute = call?.childForFieldName('function')

      expect(attribute?.type).toBe('attribute')
    })

    it('extracts object and attribute from method call', () => {
      const tree = parser.parse('name.upper()')
      const exprStatement = tree.rootNode.firstChild
      const call = exprStatement?.firstChild
      const attribute = call?.childForFieldName('function')

      const obj = attribute?.childForFieldName('object')
      const attr = attribute?.childForFieldName('attribute')

      expect(obj?.text).toBe('name')
      expect(attr?.text).toBe('upper')
    })
  })

  describe('list comprehension nodes', () => {
    it('identifies list comprehension', () => {
      const tree = parser.parse('[x for x in items]')
      const exprStatement = tree.rootNode.firstChild
      const listComp = exprStatement?.firstChild

      expect(listComp?.type).toBe('list_comprehension')
    })

    it('extracts loop variable from comprehension', () => {
      const tree = parser.parse('[x for x in items]')
      const exprStatement = tree.rootNode.firstChild
      const listComp = exprStatement?.firstChild

      // Find the for_in_clause child
      const forClause = listComp?.children.find((c) => c.type === 'for_in_clause')

      expect(forClause).toBeDefined()
      // Loop variable should be available
      const loopVar = forClause?.childForFieldName('left')
      expect(loopVar?.text).toBe('x')
    })
  })

  describe('lambda nodes', () => {
    it('identifies lambda expression', () => {
      const tree = parser.parse('lambda x: x * 2')
      const exprStatement = tree.rootNode.firstChild
      const lambda = exprStatement?.firstChild

      expect(lambda?.type).toBe('lambda')
    })

    it('extracts parameters from lambda', () => {
      const tree = parser.parse('lambda x, y: x + y')
      const exprStatement = tree.rootNode.firstChild
      const lambda = exprStatement?.firstChild
      const params = lambda?.childForFieldName('parameters')

      expect(params).toBeDefined()
      // Should have x and y as parameters
      const paramNames = params?.children
        .filter((c) => c.type === 'identifier')
        .map((c) => c.text)

      expect(paramNames).toContain('x')
      expect(paramNames).toContain('y')
    })
  })

  describe('assignment detection', () => {
    it('identifies assignment statement', () => {
      const tree = parser.parse('x = 5')
      const exprStatement = tree.rootNode.firstChild

      // In tree-sitter-python, assignment is wrapped in expression_statement
      // The assignment node is the first child of the expression_statement
      expect(exprStatement?.type).toBe('expression_statement')
      expect(exprStatement?.firstChild?.type).toBe('assignment')
    })

    it('identifies walrus operator (named expression)', () => {
      const tree = parser.parse('(x := 5)')
      const exprStatement = tree.rootNode.firstChild
      const paren = exprStatement?.firstChild
      const namedExpr = paren?.children.find((c) => c.type === 'named_expression')

      expect(namedExpr?.type).toBe('named_expression')
    })
  })

  describe('binary operation nodes', () => {
    it('identifies binary operators', () => {
      const tree = parser.parse('a + b')
      const exprStatement = tree.rootNode.firstChild
      const binOp = exprStatement?.firstChild

      expect(binOp?.type).toBe('binary_operator')
    })

    it('extracts operands from binary operation', () => {
      const tree = parser.parse('a + b')
      const exprStatement = tree.rootNode.firstChild
      const binOp = exprStatement?.firstChild

      const left = binOp?.childForFieldName('left')
      const right = binOp?.childForFieldName('right')

      expect(left?.text).toBe('a')
      expect(right?.text).toBe('b')
    })
  })

  describe('conditional expression nodes', () => {
    it('identifies conditional expression (ternary)', () => {
      const tree = parser.parse('x if condition else y')
      const exprStatement = tree.rootNode.firstChild
      const conditional = exprStatement?.firstChild

      expect(conditional?.type).toBe('conditional_expression')
    })
  })

  describe('string nodes', () => {
    it('identifies string literals', () => {
      const tree = parser.parse('"hello"')
      const exprStatement = tree.rootNode.firstChild
      const str = exprStatement?.firstChild

      expect(str?.type).toBe('string')
    })

    it('identifies f-strings', () => {
      const tree = parser.parse('f"hello {name}"')
      const exprStatement = tree.rootNode.firstChild
      const str = exprStatement?.firstChild

      // tree-sitter-python uses 'string' type for all strings including f-strings
      // but the content structure differs
      expect(str?.type).toBe('string')
    })
  })

  describe('keyword argument nodes', () => {
    it('identifies keyword arguments in function calls', () => {
      const tree = parser.parse('sorted(items, key=lambda x: x)')
      const exprStatement = tree.rootNode.firstChild
      const call = exprStatement?.firstChild
      const args = call?.childForFieldName('arguments')

      // Find keyword_argument node
      const kwarg = args?.children.find((c) => c.type === 'keyword_argument')

      expect(kwarg).toBeDefined()
      expect(kwarg?.childForFieldName('name')?.text).toBe('key')
    })
  })
})
