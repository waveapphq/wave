// The one Environment window as a person reads it: its rows and labels from top to bottom (REQ-5.2.1.28).

import { act, renderHook, screen, within } from '@testing-library/react'
import { useCanvasState } from '@/hooks/use-canvas-state'

const LABELS = ['Recent', 'Others', 'No environments found', 'Manage Environments']

export const environmentWindow = () => screen.getByTestId('run-dialog-content')
export const queryEnvironmentWindow = () => screen.queryByTestId('run-dialog-content')

export const environmentSearch = () =>
  within(environmentWindow()).getByRole('searchbox', { name: 'Search environments' })

/** The one row of an Environment; a second one for the same name fails. */
export const environmentRow = (name: string) =>
  within(environmentWindow()).getByRole('button', { name })

/** Every Environment and label the window shows, in order, for Environments of these names. */
export function shownLines(names: readonly string[]): string[] {
  const walker = document.createTreeWalker(environmentWindow(), NodeFilter.SHOW_TEXT)
  const lines: string[] = []
  while (walker.nextNode()) {
    const text = walker.currentNode.textContent!.trim()
    if (LABELS.includes(text) || names.includes(text)) lines.push(text)
  }
  return lines
}

/** The names of the filled rows: the one with the checkmark. */
export function filledRows(): string[] {
  return within(environmentWindow())
    .getAllByRole('button')
    .filter((row) => row.getAttribute('aria-current') === 'true')
    .map((row) => row.textContent!.trim())
}

/** Keeps an Environment as the one chosen in the Workbench of this tab. */
export function keepChosenEnvironment(environment: { id: string; name: string }) {
  const { result, unmount } = renderHook(() => useCanvasState([environment], true))
  act(() => result.current.setSelectedEnvironment(environment.id))
  unmount()
}
