// @vitest-environment node
/**
 * Tests for AST-based expression validation.
 *
 * These tests verify that tree-sitter based validation handles edge cases
 * that the previous regex-based validation struggled with.
 *
 * Requirements under test:
 * - Expression Validation categories and behavior
 * - AST-Based Parsing Architecture
 *
 * All expressions are raw Python (no ${...} wrapper).
 */

import '../../../utils/tree-sitter-setup'
import { describe, it, expect } from 'vitest'
import { validateExpressions } from '@/features/workbench/lib/expression-validation'
import { mapTypeToPythonType } from '@/features/workbench/lib/expression-validation/type-inference'
import { initializeTreeSitter, isInitialized, resetParser } from '@/features/workbench/lib/tree-sitter-init'
import { fastestRunMs } from '../../../utils/fastest-run'

// Note: the parser is started by tests/utils/tree-sitter-setup.ts
// Only tests that specifically test initialization behavior should reset/reinit

describe('AST-based Expression Validation', () => {
  const availableVars = new Set(['username', 'count', 'items', 'config', 'data', 'matrix'])

  describe('Initialization Integration', () => {
    it('uses AST parsing when tree-sitter is initialized', () => {
      expect(isInitialized()).toBe(true)

      // Validation should work
      const issues = validateExpressions('username', availableVars)
      expect(issues).toHaveLength(0)
    })

    // Note: the start and stop of the parser itself are tested in tree-sitter-init.test.ts

    it('reports no issue with no parser', async () => {
      expect(validateExpressions('unknown_name', availableVars)).toHaveLength(1)
      resetParser()
      try {
        expect(validateExpressions('unknown_name', availableVars)).toEqual([])
      } finally {
        await initializeTreeSitter()
      }
    })
  })

  describe('Complex Nested Comprehensions (regex struggled with these)', () => {
    it.each([
      // Regex parser had difficulty with multiple levels of nesting
      // x and y are local loop variables, matrix is external - should be valid
      { name: 'deeply nested list comprehension', expression: '[[y for y in x] for x in matrix]' },
      { name: 'comprehension with two for clauses', expression: '[a + b for a in items for b in items]' },
      { name: 'comprehension with condition', expression: '[x for x in items if x > 0]' },
      { name: 'dict comprehension', expression: '{k: v for k, v in config.items()}' },
      { name: 'set comprehension', expression: '{x for x in items}' },
      { name: 'generator expression', expression: 'sum(x * 2 for x in items)' },
      { name: 'comprehension with tuple unpacking', expression: '[(k, v) for k, v in config.items()]' },
    ])('correctly handles $name', ({ expression }) => {
      const issues = validateExpressions(expression, availableVars)

      expect(issues).toHaveLength(0)
    })

    it('flags unknown variables outside comprehension scope', () => {
      const issues = validateExpressions(
        '[x * unknown for x in items]',
        availableVars
      )

      expect(issues).toHaveLength(1)
      expect(issues[0].identifier).toBe('unknown')
    })
  })

  describe('Complex Lambda Expressions (regex struggled with these)', () => {
    it.each([
      // x and y are lambda parameters - valid
      { name: 'nested lambdas', expression: '(lambda x: lambda y: x + y)(1)(2)' },
      // count is used as default value, x and y are parameters
      { name: 'lambda with default argument', expression: '(lambda x, y=count: x + y)(5)' },
      { name: 'lambda in sorted key', expression: 'sorted(items, key=lambda item: item.name)' },
      { name: 'lambda with *args', expression: '(lambda *args: sum(args))(1, 2, 3)' },
      { name: 'lambda with **kwargs', expression: '(lambda **kwargs: len(kwargs))(a=1, b=2)' },
    ])('correctly handles $name', ({ expression }) => {
      const issues = validateExpressions(expression, availableVars)

      expect(issues).toHaveLength(0)
    })

    it('flags unknown variables in lambda body', () => {
      const issues = validateExpressions(
        '(lambda x: x + unknown)(5)',
        availableVars
      )

      expect(issues).toHaveLength(1)
      expect(issues[0].identifier).toBe('unknown')
    })
  })

  describe('String Literal Handling (regex struggled with these)', () => {
    it('does not flag identifiers in regular string literals', () => {
      const issues = validateExpressions(
        '"username"',
        new Set()  // No variables available
      )

      // 'username' inside string is not a variable reference
      expect(issues).toHaveLength(0)
    })

    it.each([
      // username inside f-string IS a reference
      { name: 'f-string with variable', expression: 'f"Hello {username}!"' },
      // {{literal}} is escaped, username is a reference
      { name: 'escaped braces in f-strings', expression: 'f"{{literal}} {username}"' },
      { name: 'nested expressions in f-strings', expression: 'f"{username.upper()}"' },
      { name: 'string concatenation', expression: '"prefix" + username + "suffix"' },
      { name: 'multiline strings', expression: '"""line1\nline2"""' },
    ])('handles $name', ({ expression }) => {
      const issues = validateExpressions(expression, availableVars)

      expect(issues).toHaveLength(0)
    })

    it('flags unknown variable in f-string', () => {
      const issues = validateExpressions(
        'f"Hello {unknown}!"',
        availableVars
      )

      expect(issues).toHaveLength(1)
      expect(issues[0].identifier).toBe('unknown')
    })
  })

  describe('Method Chain Validation (enhanced with AST)', () => {
    it.each([
      { name: 'long method chains', expression: 'username.strip().lower().replace("a", "b").upper()' },
      { name: 'method call on function result', expression: 'str(count).zfill(5)' },
      { name: 'method call on comprehension result', expression: '[x for x in items].count(0)' },
      { name: 'method call on string literal', expression: '"hello".upper()' },
    ])('handles $name', ({ expression }) => {
      const issues = validateExpressions(expression, availableVars)

      expect(issues).toHaveLength(0)
    })

    it('flags invalid method in chain', () => {
      const issues = validateExpressions(
        'username.strip().fake_method().upper()',
        availableVars
      )

      expect(issues).toHaveLength(1)
      expect(issues[0].identifier).toBe('fake_method')
    })

    it('flags unknown variables in method arguments', () => {
      const issues = validateExpressions(
        'username.replace(OLD_VAR, NEW_VAR)',
        availableVars
      )

      expect(issues).toHaveLength(2)
      expect(issues.map(i => i.identifier).sort()).toEqual(['NEW_VAR', 'OLD_VAR'])
    })

    it.each([
      // NO_VAR appears twice but should only be flagged once (deduped)
      {
        name: 'method call followed by expression',
        expression: 'my_var.upper(NO_VAR) - NO_VAR',
        identifier: 'NO_VAR',
      },
      { name: 'method call argument only', expression: 'my_var.replace(UNKNOWN, "b")', identifier: 'UNKNOWN' },
      { name: 'expression after method call', expression: 'my_var.upper() + UNKNOWN', identifier: 'UNKNOWN' },
    ])('flags unknown variables in $name', ({ expression, identifier }) => {
      const issues = validateExpressions(expression, new Set(['my_var']))

      expect(issues).toHaveLength(1)
      expect(issues[0].identifier).toBe(identifier)
    })

    it('validates variables in complex method chain with arguments', () => {
      const issues = validateExpressions(
        'data.strip().replace(old, new).lower()',
        new Set(['data', 'old', 'new'])
      )

      expect(issues).toHaveLength(0)
    })

    it('flags unknown in complex method chain arguments', () => {
      const issues = validateExpressions(
        'data.strip().replace(UNKNOWN, "x").lower()',
        new Set(['data'])
      )

      expect(issues).toHaveLength(1)
      expect(issues[0].identifier).toBe('UNKNOWN')
    })
  })

  describe('Keyword Argument Detection (enhanced with AST)', () => {
    it.each([
      // key and reverse are keyword args, not variable references
      { name: 'keyword argument names', expression: 'sorted(items, key=lambda x: x, reverse=True)' },
      { name: 'nested calls with keyword args', expression: 'max(items, key=lambda x: min(x, default=0))' },
      // count is a variable reference (equality check), not keyword arg
      { name: 'equality comparison vs keyword arg', expression: 'count == 5' },
    ])('handles $name', ({ expression }) => {
      const issues = validateExpressions(expression, availableVars)

      expect(issues).toHaveLength(0)
    })
  })

  describe('Syntax Error Detection (AST advantage)', () => {
    it.each([
      // AST should provide better position info
      { name: 'unbalanced parentheses', expression: 'func((x)', message: 'Unbalanced' },
      { name: 'unterminated triple-quoted string', expression: '"""hello', message: 'Invalid Python syntax' },
      { name: 'assignment statement', expression: 'x = 5', message: 'Assignment' },
      { name: 'walrus operator', expression: '(x := 5)', message: 'Assignment' },
    ])('detects $name', ({ expression, message }) => {
      const issues = validateExpressions(expression, availableVars)

      expect(issues).toHaveLength(1)
      expect(issues[0].message).toContain(message)
    })

    it('detects unterminated string in method argument', () => {
      // Mismatched quotes: 'N' is fine, but "nn' has opening " without closing "
      const issues = validateExpressions('my_var.replace(\'N\', "nn\')', new Set(['my_var']))

      expect(issues).toHaveLength(1)
      expect(issues[0].message).toContain('Invalid Python syntax')
    })

    it('detects unterminated string with single quote', () => {
      const issues = validateExpressions("my_var.replace('abc)", new Set(['my_var']))

      expect(issues).toHaveLength(1)
      expect(issues[0].message).toContain('Invalid Python syntax')
    })

    it('detects invalid syntax precisely', () => {
      // Note: "a + + b" is valid Python (unary +), so we use actual invalid syntax
      // "@ b" doesn't match the decorator regex (requires @letter with no space)
      // so this falls through to AST validation which catches it as invalid syntax
      const issues = validateExpressions('a + @ b', availableVars)

      expect(issues).toHaveLength(1)
      expect(issues[0].type).toBe('invalid_function')
      expect(issues[0].message).toContain('Invalid Python syntax')
    })

    it('detects incomplete expression', () => {
      const issues = validateExpressions('a +', availableVars)

      expect(issues).toHaveLength(1)
    })

    it('handles syntax error in nested context', () => {
      const issues = validateExpressions('[x for x in ]', availableVars)

      expect(issues).toHaveLength(1)
    })
  })

  describe('Security Pattern Detection (AST advantage)', () => {
    it.each([
      { name: 'dunder access in complex expression', expression: 'items.__class__.__mro__' },
      { name: 'blocked function in nested call', expression: 'str(eval("code"))' },
      { name: 'blocked function in lambda', expression: '(lambda x: exec(x))("code")' },
      { name: 'blocked function in comprehension', expression: '[eval(x) for x in items]' },
    ])('detects $name', ({ expression }) => {
      const issues = validateExpressions(expression, availableVars)

      expect(issues).toHaveLength(1)
      expect(issues[0].type).toBe('blocked_function')
    })
  })

  describe('Position Accuracy (AST advantage)', () => {
    it('provides accurate positions for unknown variable', () => {
      const value = 'unknown'
      const issues = validateExpressions(value, availableVars)

      expect(issues).toHaveLength(1)
      expect(issues[0].from).toBe(0)
      expect(issues[0].to).toBe(7) // length of 'unknown'
    })

    it('provides accurate positions for expression', () => {
      const value = 'foo + bar'
      const issues = validateExpressions(value, availableVars)

      expect(issues).toHaveLength(2)
      // Both issues span the entire expression since it's one raw expression
      expect(issues[0].from).toBe(0)
      expect(issues[0].to).toBe(value.length)
      expect(issues[1].from).toBe(0)
      expect(issues[1].to).toBe(value.length)
    })

    it('provides accurate positions in complex expression', () => {
      const value = 'len(unknown_var)'
      const issues = validateExpressions(value, availableVars)

      expect(issues).toHaveLength(1)
      expect(issues[0].identifier).toBe('unknown_var')
      // AST should pinpoint the identifier within the expression
    })
  })

  describe('Type-aware Validation (existing, verify still works)', () => {
    it('validates methods against variable type', () => {
      const varTypes = new Map([['username', 'string']])

      // String method on string - valid
      const validIssues = validateExpressions(
        'username.upper()',
        availableVars,
        varTypes
      )
      expect(validIssues).toHaveLength(0)

      // List method on string - invalid
      const invalidIssues = validateExpressions(
        'username.append(1)',
        availableVars,
        varTypes
      )
      expect(invalidIssues).toHaveLength(1)
      expect(invalidIssues[0].message).toContain('append')
    })

    it('tracks type through method chain', () => {
      const varTypes = new Map([['username', 'string']])

      // isupper() returns bool, which doesn't have upper()
      const issues = validateExpressions(
        'username.isupper().upper()',
        availableVars,
        varTypes
      )

      expect(issues).toHaveLength(1)
      expect(issues[0].identifier).toBe('upper')
    })
  })

  describe('Variable Suggestion (existing, verify still works)', () => {
    it('suggests similar variable for typos', () => {
      const issues = validateExpressions('usernam', availableVars)

      expect(issues).toHaveLength(1)
      expect(issues[0].suggestion).toBe('username')
      expect(issues[0].message).toContain("Did you mean 'username'")
    })

    it('does not suggest when no similar variable exists', () => {
      const issues = validateExpressions('xyz', availableVars)

      expect(issues).toHaveLength(1)
      expect(issues[0].suggestion).toBeUndefined()
    })
  })

  describe('Edge Cases That Regex Struggled With', () => {
    it.each([
      { name: 'parenthesized expression', expression: '(count + 1)' },
      { name: 'double parentheses', expression: '((count))' },
      { name: 'string with special characters', expression: '"hello\\nworld"' },
      { name: 'raw string', expression: 'r"hello\\nworld"' },
      { name: 'bytes literal', expression: 'b"bytes"' },
      { name: 'subscript with negative index', expression: 'items[-1]' },
      { name: 'subscript with slice', expression: 'items[1:3:2]' },
      { name: 'attribute access on subscript', expression: 'items[0].upper()' },
      { name: 'star expression in call', expression: 'max(*items)' },
      { name: 'double star expression in call', expression: 'dict(**config)' },
      { name: 'comparison operators', expression: 'count >= 0 and count <= 100' },
      { name: 'identity operators', expression: 'username is not None' },
      { name: 'membership operators', expression: 'username in items' },
      { name: 'bitwise operators', expression: 'count & 0xFF | 0x100 ^ 0x10' },
      { name: 'shift operators', expression: 'count << 2 >> 1' },
      { name: 'power operator', expression: 'count ** 2' },
      { name: 'floor division', expression: 'count // 2' },
      { name: 'modulo', expression: 'count % 2' },
      {
        name: 'complex mixed expression',
        expression: 'sorted([x.strip() for x in items if len(x) > 0], key=lambda y: y.lower())',
      },
    ])('handles $name', ({ expression }) => {
      const issues = validateExpressions(expression, availableVars)
      expect(issues).toHaveLength(0)
    })

    it('handles complex ternary', () => {
      const issues = validateExpressions(
        'a if b else c if d else e',
        new Set(['a', 'b', 'c', 'd', 'e'])
      )
      expect(issues).toHaveLength(0)
    })
  })
})

describe('Expression Type Checking (Level 3)', () => {
  const availableVars = new Set(['my_var', 'count', 'name', 'items', 'data'])

  describe('Method Argument Count Validation', () => {
    it.each([
      {
        name: '.upper() with 1 argument (takes 0)',
        variable: 'my_var',
        expression: 'my_var.upper(1)',
        message: "Method 'upper' takes 0 arguments, got 1",
      },
      {
        name: '.replace() with 1 argument (takes 2-3)',
        variable: 'my_var',
        expression: 'my_var.replace("a")',
        message: "Method 'replace' takes 2-3 arguments, got 1",
      },
      {
        name: '.replace() with too many arguments',
        variable: 'my_var',
        expression: 'my_var.replace("a", "b", 1, "extra")',
        message: "Method 'replace' takes 2-3 arguments, got 4",
      },
      {
        name: '.split() with too many arguments',
        variable: 'my_var',
        expression: 'my_var.split(",", 5, "extra")',
        message: "Method 'split' takes 0-2 arguments, got 3",
      },
      {
        name: 'wrong arg count in complex expression',
        variable: 'data',
        expression: 'data.strip().upper(1).lower()',
        message: "Method 'upper' takes 0 arguments, got 1",
      },
    ])('flags $name', ({ variable, expression, message }) => {
      const varTypes = new Map([[variable, 'str']])
      const issues = validateExpressions(expression, availableVars, varTypes)

      expect(issues).toHaveLength(1)
      expect(issues[0].message).toBe(message)
    })

    it.each([
      { name: '.strip() with 0 arguments', expression: 'my_var.strip()' },
      { name: '.strip() with 1 argument', expression: 'my_var.strip(" ")' },
      { name: '.replace() with 2 arguments', expression: 'my_var.replace("a", "b")' },
      { name: '.replace() with 3 arguments', expression: 'my_var.replace("a", "b", 1)' },
    ])('allows $name', ({ expression }) => {
      const varTypes = new Map([['my_var', 'str']])
      const issues = validateExpressions(expression, availableVars, varTypes)

      expect(issues).toHaveLength(0)
    })

    it('validates list method arg counts', () => {
      const varTypes = new Map([['items', 'list']])
      const issues = validateExpressions('items.count()', availableVars, varTypes)

      expect(issues).toHaveLength(1)
      expect(issues[0].message).toBe("Method 'count' takes 1 argument, got 0")
    })

    it('skips arg count validation when type is unknown', () => {
      // When we don't know the type, we can't validate arg counts
      const issues = validateExpressions('my_var.upper(1)', availableVars)

      // Should still pass since we don't know if my_var supports upper with 1 arg
      expect(issues).toHaveLength(0)
    })
  })

  describe('Operator Type Checking', () => {
    it.each([
      {
        name: 'string - int operation',
        variable: 'my_var',
        expression: 'my_var - 1',
        message: "Cannot use '-' with str and int",
      },
      {
        name: 'string - int after method call',
        variable: 'my_var',
        expression: 'my_var.upper() - 1',
        message: "Cannot use '-' with str and int",
      },
      {
        name: 'string / int operation',
        variable: 'name',
        expression: 'name / 2',
        message: "Cannot use '/' with str and int",
      },
      {
        name: 'string + int (type mismatch)',
        variable: 'name',
        expression: 'name + 1',
        message: "Cannot use '+' with str and int - use str() to convert",
      },
    ])('flags $name', ({ variable, expression, message }) => {
      const varTypes = new Map([[variable, 'str']])
      const issues = validateExpressions(expression, availableVars, varTypes)

      expect(issues).toHaveLength(1)
      expect(issues[0].message).toBe(message)
    })

    it('flags int - string literal operation', () => {
      // Note: String literals are caught by the regex-based findInvalidStringOperation check
      // before the AST-based type checker runs, so the message is from that check
      const varTypes = new Map([['count', 'int']])
      const issues = validateExpressions('count - "hello"', availableVars, varTypes)

      expect(issues).toHaveLength(1)
      expect(issues[0].message).toBe('Cannot subtract string')
    })

    it('flags int - string variable operation', () => {
      // When both operands are variables, the AST-based type checker runs
      const varTypes = new Map([['count', 'int'], ['name', 'str']])
      const issues = validateExpressions('count - name', new Set(['count', 'name']), varTypes)

      expect(issues).toHaveLength(1)
      expect(issues[0].message).toBe("Cannot use '-' with int and str")
    })

    it('allows int + int operation', () => {
      const varTypes = new Map([['count', 'int']])
      const issues = validateExpressions('count + 1', availableVars, varTypes)

      expect(issues).toHaveLength(0)
    })

    it('allows string + string operation', () => {
      const varTypes = new Map([['name', 'str']])
      const issues = validateExpressions('name + " suffix"', availableVars, varTypes)

      expect(issues).toHaveLength(0)
    })

    it('allows string * int operation (repetition)', () => {
      const varTypes = new Map([['name', 'str']])
      const issues = validateExpressions('name * 3', availableVars, varTypes)

      expect(issues).toHaveLength(0)
    })

    it('flags list - list operation', () => {
      const varTypes = new Map([['items', 'list']])
      const issues = validateExpressions('items - items', availableVars, varTypes)

      expect(issues).toHaveLength(1)
      expect(issues[0].message).toBe("Cannot use '-' with list and list")
    })

    it('allows list + list operation', () => {
      const varTypes = new Map([['items', 'list']])
      const issues = validateExpressions('items + items', availableVars, varTypes)

      expect(issues).toHaveLength(0)
    })

    it('skips type checking when types are unknown', () => {
      // No type info provided
      const issues = validateExpressions('my_var - 1', availableVars)

      // Should pass since we don't know my_var's type
      expect(issues).toHaveLength(0)
    })

    it('validates nested binary operations', () => {
      const varTypes = new Map([['count', 'int'], ['name', 'str']])
      const issues = validateExpressions('count + 1 - name', availableVars, varTypes)

      expect(issues).toHaveLength(1)
      // (count + 1) is int, name is str, so int - str is invalid
      expect(issues[0].message).toBe("Cannot use '-' with int and str")
    })

    it('allows float operations', () => {
      const varTypes = new Map([['my_var', 'float']])
      const issues = validateExpressions('my_var + 1.5', availableVars, varTypes)

      expect(issues).toHaveLength(0)
    })

    it('allows int and float mixed arithmetic', () => {
      const varTypes = new Map([['count', 'int']])
      const issues = validateExpressions('count + 1.5', availableVars, varTypes)

      expect(issues).toHaveLength(0)
    })

    it('flags dict arithmetic operations', () => {
      const varTypes = new Map([['data', 'dict']])
      const issues = validateExpressions('data + 1', availableVars, varTypes)

      expect(issues).toHaveLength(1)
      expect(issues[0].message).toBe("Cannot use '+' with dict and int")
    })

    const TYPES = new Map([
      ['name', 'string'],
      ['count', 'integer'],
      ['rate', 'float'],
      ['items', 'array'],
      ['ready', 'boolean'],
    ])
    const NAMES = new Set(TYPES.keys())
    const messages = (expression: string) =>
      validateExpressions(expression, NAMES, TYPES).map((issue) => issue.message)

    const STR_INT = "Cannot use '+' with str and int - use str() to convert"
    const INT_STR = "Cannot use '+' with int and str - use str() to convert"
    const FLOAT_STR = "Cannot use '+' with float and str"
    const LIST_INT = "Cannot use '+' with list and int"

    it.each([
      ['items * items', "Cannot use '*' with list and list"],
      ['items * rate', "Cannot use '*' with list and float"],
      ['count / name', "Cannot use '/' with int and str"],
      ['count // name', "Cannot use '//' with int and str"],
      ['count ** name', "Cannot use '**' with int and str"],
      ['count - name', "Cannot use '-' with int and str"],
      ['count % name', "Cannot use '%' with int and str"],
      ['len(items) + name', INT_STR],
      ['count / 2 + name', FLOAT_STR],
      ['count // 2 + name', INT_STR],
      ['count // rate + name', FLOAT_STR],
      ['rate // count + name', FLOAT_STR],
      ['rate + 1 + name', FLOAT_STR],
      ['count + rate + name', FLOAT_STR],
      ['count + 1 - name', "Cannot use '-' with int and str"],
      ['name + name + count', STR_INT],
      ['items + items + count', LIST_INT],
      ['name * 3 + count', STR_INT],
      ['items * 2 + count', LIST_INT],
      ['3 * name + count', STR_INT],
      ['2 * items + count', LIST_INT],
      ['name % count + count', STR_INT],
      ['name - count + count', "Cannot use '-' with str and int"],
      ['-count + name', INT_STR],
      ['(count + 1) + name', INT_STR],
      ['str(name + count)', STR_INT],
    ])('flagged: %s', (expression, message) => {
      expect(messages(expression)).toEqual([message])
    })

    it.each([
      ['name * 3'],
      ['3 * name'],
      ['items * 2'],
      ['2 * items'],
      ['count * rate'],
      ['count - 1'],
      ['count / 2'],
      ['count // 2'],
      ['count ** 2'],
      ['count % 2'],
      ['name % count'],
      ['name % name'],
      ['count | 4'],
      ['abs(count) + 1'],
      ['items[0].strip() + name'],
      ['items[0] + name + name'],
      ['-abs(count) + 1'],
      ['count + (1 if ready else 2)'],
      ['str(count + 1)'],
    ])('not flagged: %s', (expression) => {
      expect(messages(expression)).toEqual([])
    })

    it('a type name with no mapping reads as unknown', () => {
      expect(mapTypeToPythonType('column')).toBe('unknown')
    })
  })
})

describe('AST Validation Performance', () => {
  // The parser is started by tests/utils/tree-sitter-setup.ts

  it('validates typical expressions in under 10ms', async () => {
    const availableVars = new Set(['username', 'count', 'items', 'config'])

    const expressions = [
      'username',
      'username.upper()',
      'len(items)',
      'count + 1',
      '[x for x in items]',
      'sorted(items, key=lambda x: x.name)',
    ]

    for (const expr of expressions) {
      // Per design doc: subsequent validations < 10ms
      expect(await fastestRunMs(() => validateExpressions(expr, availableVars)), expr).toBeLessThan(10)
    }
  })

  it('handles a complex expression efficiently', async () => {
    const availableVars = new Set(['a', 'b', 'c', 'd', 'e'])

    expect(await fastestRunMs(() => validateExpressions('a + b + c + d + e', availableVars))).toBeLessThan(50)
  })
})
