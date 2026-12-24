// @vitest-environment node

/** An icon button names its size; a size class beside a named size never takes effect (REQ-5.2.1.6). */

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = resolve(process.cwd(), 'src')
/** Already drawn 32 by 32, and kept as it is. */
const KEPT = 'data-testid="toolbar-close-button"'

function sources(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return sources(path)
    return entry.name.endsWith('.tsx') ? [path] : []
  })
}

/** The opening tag at this place, up to the > that closes it outside every brace. */
function openingTag(text: string, start: number): string {
  let depth = 0
  for (let at = start; at < text.length; at += 1) {
    if (text[at] === '{') depth += 1
    else if (text[at] === '}') depth -= 1
    else if (text[at] === '>' && depth === 0 && text[at - 1] !== '=') return text.slice(start, at + 1)
  }
  return text.slice(start)
}

/** Every Button whose class asks for a square of its own. */
function squaredByClass(file: string): string[] {
  const text = readFileSync(file, 'utf8')
  return [...text.matchAll(/<Button\b/g)]
    .map(({ index }) => ({ index, tag: openingTag(text, index) }))
    .filter(({ tag }) => !tag.includes(KEPT))
    .filter(({ tag }) => /(?<![!\w-])h-([6-9])\b[^'"`]*\bw-\1\b/.test(tag))
    .map(({ index }) => `${relative(SRC, file)}:${text.slice(0, index).split('\n').length}`)
}

describe('icon buttons', () => {
  it('no Button sets a square size by class', () => {
    const files = sources(SRC)
    const withButtons = files.filter((file) => /<Button\b/.test(readFileSync(file, 'utf8')))
    expect(withButtons.length).toBeGreaterThan(50)

    expect(files.flatMap(squaredByClass).join('\n')).toBe('')
  })
})
