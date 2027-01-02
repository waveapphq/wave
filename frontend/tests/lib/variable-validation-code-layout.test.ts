// @vitest-environment node

/** REQ-3.1.3.19: the pretty Code layout indents nested maps and lists; the line layout stays one line. */

import { describe, it, expect } from 'vitest'

import {
  parseArrayCode,
  parseMapCode,
  serializeArrayForCode,
  serializeComplexForCode,
  serializeMapForCode,
} from '@/lib/variable-validation'

const TIMING = { connect_ms: 12, tls: { handshake_ms: 30, resumed: false }, hops: [1, 2] }
const HOPS = [
  { host: 'edge-1', rtt: [4, 5] },
  { host: 'core-2', tags: { zone: 'b' } },
]

describe('serializeMapForCode - pretty layout', () => {
  it('indents a nested map and list at their depth, two spaces a level', () => {
    expect(serializeMapForCode({ timing: TIMING }, { timing: 'map' })).toBe(
      JSON.stringify({ timing: TIMING }, null, 2),
    )
  })

  it('indents nested values beside typed scalars', () => {
    expect(serializeMapForCode({ n: '16', timing: TIMING }, { n: 'integer', timing: 'map' })).toBe(
      '{\n  "n": 16,\n' + JSON.stringify({ timing: TIMING }, null, 2).slice(2),
    )
  })

  it('indents a nested value held as its JSON text, keeping exact digits', () => {
    expect(
      serializeMapForCode({ id: '{"n": 12345678901234567890, "r": [1.50, "x"]}' }, { id: 'map' }),
    ).toBe('{\n  "id": {\n    "n": 12345678901234567890,\n    "r": [\n      1.50,\n      "x"\n    ]\n  }\n}')
  })

  it('indents a nested value beside an expression value written bare', () => {
    expect(
      serializeMapForCode({ app: "'a'", cfg: { a: 1 } }, { app: 'string', cfg: 'map' }, new Set(['app'])),
    ).toBe('{\n  "app": {{ \'a\' }},\n  "cfg": {\n    "a": 1\n  }\n}')
  })

  it('writes an empty nested map or list as {} or []', () => {
    expect(serializeMapForCode({ a: {}, b: [] }, { a: 'map', b: 'array' })).toBe('{\n  "a": {},\n  "b": []\n}')
  })
})

describe('serializeArrayForCode - pretty layout', () => {
  it('indents nested maps and lists at their depth, two spaces a level', () => {
    expect(serializeArrayForCode(HOPS, ['map', 'map'])).toBe(JSON.stringify(HOPS, null, 2))
  })

  it('indents a nested list item', () => {
    expect(serializeArrayForCode([['a', ['b']]], ['array'])).toBe(
      '[\n  [\n    "a",\n    [\n      "b"\n    ]\n  ]\n]',
    )
  })

  it('indents a nested item held as its JSON text', () => {
    expect(serializeArrayForCode(['{"stat": "count", "n": 7}'], ['map'])).toBe(
      '[\n  {\n    "stat": "count",\n    "n": 7\n  }\n]',
    )
  })

  it('writes a nested JS number in plain digits', () => {
    expect(serializeArrayForCode([{ a: 1e21 }], ['map'])).toBe('[\n  {\n    "a": 1000000000000000000000\n  }\n]')
  })

  it('keeps the raw text of a nested item that is not valid JSON, so the Code view flags it', () => {
    expect(serializeArrayForCode(['[1,'], ['array'])).toBe('[\n  [1,\n]')
  })
})

describe('serializeComplexForCode - the watcher read Code view', () => {
  it('indents nested values of a map with declared element types', () => {
    expect(serializeComplexForCode('map', { timing: TIMING }, { timing: 'map' })).toBe(
      JSON.stringify({ timing: TIMING }, null, 2),
    )
  })

  it('indents nested values of a list with declared element types', () => {
    expect(serializeComplexForCode('array', HOPS, ['map', 'map'])).toBe(JSON.stringify(HOPS, null, 2))
  })

  it('indents nested values of a list with no element types', () => {
    expect(serializeComplexForCode('array', HOPS)).toBe(JSON.stringify(HOPS, null, 2))
  })
})

describe('Code view round trip', () => {
  it('writes the parsed indented map back to the same indented text', () => {
    const text = JSON.stringify({ timing: TIMING }, null, 2)
    const { value, types } = parseMapCode(text)
    expect(types).toEqual({ timing: 'map' })
    expect(serializeMapForCode(value, types)).toBe(text)
  })

  it('writes the parsed indented list back to the same indented text', () => {
    const text = JSON.stringify(HOPS, null, 2)
    const { items, types } = parseArrayCode(text)
    expect(types).toEqual(['map', 'map'])
    expect(serializeArrayForCode(items, types)).toBe(text)
  })
})

describe('one-line layout of the window fields', () => {
  it('keeps nested maps and lists on one line', () => {
    expect(serializeMapForCode({ timing: TIMING }, { timing: 'map' }, undefined, 'line')).toBe(
      '{"timing": {"connect_ms": 12, "tls": {"handshake_ms": 30, "resumed": false}, "hops": [1, 2]}}',
    )
    expect(serializeArrayForCode(HOPS, ['map', 'map'], 'line')).toBe(
      '[{"host": "edge-1", "rtt": [4, 5]}, {"host": "core-2", "tags": {"zone": "b"}}]',
    )
  })
})
