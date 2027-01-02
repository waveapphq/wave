import { fireEvent } from '@testing-library/react'

// jsdom runs no animation, so this keeps a closing dialog in the document while it would fade.
const FADE = '[role="alertdialog"][data-state="closed"] { animation-name: fade-out; }'

/** Runs `body` while a closing confirmation dialog fades instead of leaving at once. */
export async function whileDialogsFade(body: () => Promise<void>): Promise<void> {
  const style = document.createElement('style')
  style.textContent = FADE
  document.head.append(style)
  try {
    await body()
  } finally {
    style.remove()
  }
}

/** Clicks `button` and returns what its handler threw, which React reports to the window. */
export function clickAndCatch(button: HTMLElement): unknown[] {
  const thrown: unknown[] = []
  const onError = (event: ErrorEvent) => {
    event.preventDefault()
    thrown.push(event.error)
  }
  window.addEventListener('error', onError)
  fireEvent.click(button)
  window.removeEventListener('error', onError)
  return thrown
}
