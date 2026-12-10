/** Switches the app between the light and the dark theme through the shell's own toggle. */

import { expect, type Page } from './playwright-fixtures'

/** Clicks the theme toggle, waits for the page to carry the other theme, and returns it. */
export async function toggleTheme(page: Page): Promise<'light' | 'dark'> {
  const html = page.locator('html')
  const before = await html.getAttribute('data-theme')
  const name = before === 'dark' ? /switch to light mode/i : /switch to dark mode/i
  await page.getByRole('button', { name }).first().click()
  const after = before === 'dark' ? 'light' : 'dark'
  await expect(html).toHaveAttribute('data-theme', after)
  return after
}

/** The kinds of an expression field's tokens, each with its own syntax color (REQ-5.2.1.8). */
export type TokenKind = 'variable' | 'function' | 'keyword' | 'string'

/** Each token kind's color in the dark theme. */
export const DARK_TOKEN_COLORS: Readonly<Record<TokenKind, string>> = {
  variable: '#22d3ee',
  function: '#61afef',
  keyword: '#c678dd',
  string: '#98c379',
}

// The hue range of each kind's color family: variable names cyan, function names blue, keywords purple, strings green.
const TOKEN_HUES: Readonly<Record<TokenKind, readonly [number, number]>> = {
  variable: [170, 200],
  function: [200, 240],
  keyword: [255, 320],
  string: [75, 160],
}

function hsl(hex: string): { hue: number; saturation: number; lightness: number } {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const lightness = (max + min) / 2
  const delta = max - min
  if (delta === 0) return { hue: 0, saturation: 0, lightness }
  const saturation = delta / (1 - Math.abs(2 * lightness - 1))
  let hue: number
  if (max === r) hue = ((g - b) / delta + 6) % 6
  else if (max === g) hue = (b - r) / delta + 2
  else hue = (r - g) / delta + 4
  return { hue: hue * 60, saturation, lightness }
}

/** Why `color` (sRGB hex) is not the `kind` token's color in `theme`, or null when it is: the dark color itself, or in the light theme a darker shade of its family. */
export function tokenColorProblem(color: string, kind: TokenKind, theme: 'dark' | 'light'): string | null {
  const dark = DARK_TOKEN_COLORS[kind]
  if (theme === 'dark') return color === dark ? null : `${color} is not the dark theme's ${kind} color ${dark}`
  const shade = hsl(color)
  const [from, to] = TOKEN_HUES[kind]
  if (shade.saturation < 0.3 || shade.hue < from || shade.hue > to) return `${color} is not in the ${kind} color family`
  if (shade.lightness >= hsl(dark).lightness) return `${color} is not darker than the dark theme's ${kind} color ${dark}`
  return null
}

/** The theme the page shows now. */
export async function pageTheme(page: Page): Promise<'light' | 'dark'> {
  return (await page.locator('html').getAttribute('data-theme')) === 'light' ? 'light' : 'dark'
}
