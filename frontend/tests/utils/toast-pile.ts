// The toasts as a person sees them, with the app's own toast styles in the page (REQ-5.2.1.19).

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { screen, within } from '@testing-library/react'

/** Puts every toast rule of index.css into the page, so what it hides reads as hidden. */
export function installToastStyles(): () => void {
  const css = readFileSync(resolve(process.cwd(), 'src/app/index.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const style = document.createElement('style')
  style.textContent = (css.match(/[^{}]*toast[^{}]*\{[^{}]*\}/g) ?? []).join('\n')
  document.head.append(style)
  return () => style.remove()
}

/** Every open toast, in page order: the order of the open stack from top to bottom, and of the Tab key. */
export const openToasts = () => Array.from(document.querySelectorAll<HTMLElement>('[data-toast]'))

export const toastWith = (text: string) => {
  const found = openToasts().filter((toast) => toast.textContent!.includes(text))
  if (found.length !== 1) throw new Error(`${found.length} open toasts hold "${text}"`)
  return found[0]
}

const textOf = (toast: HTMLElement) => toast.querySelector('.text-sm')!.textContent!

export const toastTexts = () => openToasts().map(textOf)

/** False when the element, or anything around it, is hidden or transparent. */
export function isSeen(element: Element): boolean {
  for (let at: Element | null = element; at && at !== document.body; at = at.parentElement) {
    const { opacity, visibility, display } = getComputedStyle(at)
    if (opacity === '0' || visibility === 'hidden' || display === 'none') return false
    if (at.classList.contains('opacity-0') || at.classList.contains('invisible')) return false
  }
  return true
}

export const closeButton = (toast: HTMLElement) =>
  within(toast).getByRole('button', { name: 'Dismiss notification', hidden: true })

/** The texts of the toasts whose X shows. */
export const closable = () => openToasts().filter((toast) => isSeen(closeButton(toast))).map(textOf)

function layerOf(toast: HTMLElement): number {
  const container = screen.getByTestId('toasts')
  for (let at: HTMLElement | null = toast; at && at !== container; at = at.parentElement) {
    const layer = Number.parseInt(getComputedStyle(at).zIndex, 10)
    if (!Number.isNaN(layer)) return layer
  }
  return 0
}

const frontToBack = () =>
  openToasts()
    .filter(isSeen)
    .sort((a, b) => layerOf(b) - layerOf(a))

/** The cards seen in the pile at rest, from the front one to the back one. */
export const pileAtRest = () => frontToBack().map(textOf)

/** The card the pointer meets first. */
export const frontToast = () => frontToBack()[0]

/** The bar of the time left in a toast. */
export const timeBar = (toast: HTMLElement) => toast.querySelector('[data-toast-bar]')

/** The thin line between info and success above and errors and warnings below. */
export function lineSeen(): boolean {
  const line = document.querySelector('[data-toast-line]')
  return line !== null && isSeen(line)
}
