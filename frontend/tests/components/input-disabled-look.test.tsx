/** The disabled look of Input and SearchInput, and no second fade inside a faded Settings row (REQ-5.2.1.6). */

import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { Input } from '@/components/ui/input'
import { SearchInput } from '@/components/ui/search-input'
import { SettingsRowGroup } from '@/features/settings/components/settings-row-group'

interface CssRule {
  selectors: string[]
  declarations: Map<string, string>
  order: number
}

/** The innermost rules of the app stylesheet, in source order. */
function appRules(): CssRule[] {
  const css = readFileSync(resolve(__dirname, '..', '..', 'src', 'app', 'index.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const rules: CssRule[] = []
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const declarations = new Map<string, string>()
    for (const part of match[2].split(';')) {
      const at = part.indexOf(':')
      if (at > 0) declarations.set(part.slice(0, at).trim(), part.slice(at + 1).trim())
    }
    rules.push({ selectors: splitSelectors(match[1].trim()), declarations, order: rules.length })
  }
  return rules
}

/** Splits a selector list on its top-level commas. */
function splitSelectors(list: string): string[] {
  const out: string[] = []
  let depth = 0
  let current = ''
  for (const char of list) {
    if (char === '(') depth += 1
    if (char === ')') depth -= 1
    if (char === ',' && depth === 0) {
      out.push(current.trim())
      current = ''
    } else {
      current += char
    }
  }
  if (current.trim()) out.push(current.trim())
  return out
}

function matches(element: Element, selector: string): boolean {
  try {
    return element.matches(selector)
  } catch {
    // A selector jsdom cannot read (an at-rule header, a pseudo-element) never applies here.
    return false
  }
}

function specificity(selector: string): number {
  const ids = (selector.match(/#[\w-]+/g) ?? []).length
  const classes = (selector.match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+/g) ?? []).length
  const types = (selector.replace(/\[[^\]]+\]|\.[\w-]+|#[\w-]+|:+[\w-]+(\([^)]*\))?/g, ' ').match(/[a-z][\w-]*/gi) ?? []).length
  return ids * 10000 + classes * 100 + types
}

/** The value the app stylesheet gives `property` on `element` (static state, no hover). */
function cssValue(element: Element, property: string): string | undefined {
  let best: { rank: number; order: number; value: string } | undefined
  for (const rule of appRules()) {
    const value = rule.declarations.get(property)
    if (value === undefined) continue
    for (const selector of rule.selectors) {
      if (/:hover|:focus/.test(selector) || !matches(element, selector)) continue
      const rank = specificity(selector)
      if (!best || rank > best.rank || (rank === best.rank && rule.order > best.order)) {
        best = { rank, order: rule.order, value }
      }
    }
  }
  return best?.value
}

/** Whether a hover gives a disabled field another border color. */
function hoverChangesBorder(element: Element): boolean {
  let best: { rank: number; order: number; value: string } | undefined
  for (const rule of appRules()) {
    const value = rule.declarations.get('border-color')
    if (value === undefined) continue
    for (const selector of rule.selectors) {
      if (!selector.includes(':hover')) continue
      if (!matches(element, selector.replaceAll(':hover', ''))) continue
      const rank = specificity(selector)
      if (!best || rank > best.rank || (rank === best.rank && rule.order > best.order)) {
        best = { rank, order: rule.order, value }
      }
    }
  }
  return best !== undefined && best.value !== 'var(--color-border-default)'
}

describe('Disabled Input and SearchInput look disabled (REQ-5.2.1.6)', () => {
  it.each([
    ['Input', () => render(<Input aria-label="Proxy host" disabled />), () => screen.getByRole('textbox', { name: 'Proxy host' })],
    ['SearchInput', () => render(<SearchInput aria-label="Search hosts" disabled />), () => screen.getByRole('searchbox', { name: 'Search hosts' })],
  ])('%s: muted background, half strength, not-allowed cursor, no hover border', (_name, mount, field) => {
    mount()
    const control = field()
    expect(control).toBeDisabled()
    expect(control).toHaveClass('input-disabled')

    expect(cssValue(control, 'background-color')).toBe('var(--color-bg-muted)')
    expect(cssValue(control, 'opacity')).toBe('0.5')
    expect(cssValue(control, 'cursor')).toBe('not-allowed')
    expect(hoverChangesBorder(control)).toBe(false)
  })

  it('an enabled Input keeps full strength', () => {
    render(<Input aria-label="Proxy host" />)
    const control = screen.getByRole('textbox', { name: 'Proxy host' })
    expect(control).not.toHaveClass('input-disabled')
    expect(cssValue(control, 'opacity')).toBeUndefined()
  })
})

describe('A disabled field inside a faded Settings row does not fade again (REQ-5.2.1.6)', () => {
  it('keeps full strength inside the faded row, which carries the fade', () => {
    render(
      <SettingsRowGroup>
        <SettingsRowGroup.Row
          data-testid="username-row"
          label="Username"
          muted
          control={<Input aria-label="Username" disabled />}
        />
      </SettingsRowGroup>,
    )
    const row = screen.getByTestId('username-row')
    const control = screen.getByRole('textbox', { name: 'Username' })
    expect(row).toHaveClass('opacity-50')
    expect(control).toHaveClass('input-disabled')

    expect(['1', undefined]).toContain(cssValue(control, 'opacity'))
  })

  it('fades a disabled field in a row that is not faded', () => {
    render(
      <SettingsRowGroup>
        <SettingsRowGroup.Row label="Proxy host" control={<Input aria-label="Proxy host" disabled />} />
      </SettingsRowGroup>,
    )
    const control = screen.getByRole('textbox', { name: 'Proxy host' })
    expect(control).toHaveClass('input-disabled')

    expect(cssValue(control, 'opacity')).toBe('0.5')
  })
})
