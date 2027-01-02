// The busy look every working button shares: its word stays, with one spinner in front of it (REQ-5.2.1.20).

import { within } from '@testing-library/react'
import { expect } from 'vitest'

/** Expects the button to be working: disabled, busy, its own word in view and a spinner before it. */
export function expectBusyButton(button: HTMLElement, word: string) {
  expect(button).toBeDisabled()
  expect(button.textContent?.replace(/\s+/g, ' ').trim()).toBe(word)
  expect(button).toHaveAttribute('aria-busy', 'true')

  const spinner = within(button).getByTestId('button-spinner')
  expect(button.querySelectorAll('.animate-spin')).toHaveLength(1)
  expect(hiddenText(button)).toBe('')
  expect(spinner.closest('.invisible, .absolute')).toBeNull()
  expect(textBefore(button, spinner)).toBe('')
}

/** Expects the button to look as before its work. */
export function expectRestingButton(button: HTMLElement, word: string) {
  expect(button.textContent?.replace(/\s+/g, ' ').trim()).toBe(word)
  expect(button).not.toHaveAttribute('aria-busy', 'true')
  expect(within(button).queryByTestId('button-spinner')).toBeNull()
}

function hiddenText(button: HTMLElement): string {
  return Array.from(button.querySelectorAll('.invisible'))
    .map((element) => element.textContent)
    .join('')
}

function textBefore(button: HTMLElement, element: Element): string {
  const range = button.ownerDocument.createRange()
  range.setStart(button, 0)
  range.setEndBefore(element)
  return range.toString().trim()
}
