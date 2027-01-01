/** Lays out floating sheets in jsdom: a set size wins, else the content's height, and nothing once off the page. */

import { act } from '@testing-library/react'
import { onTestFinished, vi } from 'vitest'

interface SheetLayout {
  /** The height the content needs from now on; `settle` reports it. */
  contentHeight: (height: number) => void
  /** Runs the resize observers, as a browser does after each layout. */
  settle: () => void
}

export function layOutSheets(initialHeight: number): SheetLayout {
  let content = initialHeight
  const size = (sheet: HTMLElement) => ({
    width: sheet.isConnected ? Number.parseFloat(sheet.style.width) || 0 : 0,
    height: sheet.isConnected ? Number.parseFloat(sheet.style.height) || content : 0,
  })
  const rect = (sheet: HTMLElement) => {
    const { width, height } = size(sheet)
    return { x: 0, y: 0, left: 0, top: 0, right: width, bottom: height, width, height, toJSON: () => ({}) }
  }
  // On the dialog prototype, so every other element keeps its own metrics.
  const sheets = HTMLDialogElement.prototype
  Object.defineProperties(sheets, {
    offsetWidth: { configurable: true, get(this: HTMLElement) { return size(this).width } },
    offsetHeight: { configurable: true, get(this: HTMLElement) { return size(this).height } },
    getBoundingClientRect: { configurable: true, value(this: HTMLElement) { return rect(this) } },
  })
  onTestFinished(() => {
    for (const name of ['offsetWidth', 'offsetHeight', 'getBoundingClientRect']) Reflect.deleteProperty(sheets, name)
  })

  const watched = new Map<ResizeObserver, { report: ResizeObserverCallback; targets: Set<Element> }>()
  vi.stubGlobal('ResizeObserver', class implements ResizeObserver {
    private readonly targets = new Set<Element>()

    constructor(report: ResizeObserverCallback) {
      watched.set(this, { report, targets: this.targets })
    }

    observe(target: Element) {
      this.targets.add(target)
    }

    unobserve(target: Element) {
      this.targets.delete(target)
    }

    disconnect() {
      this.targets.clear()
    }
  })

  return {
    contentHeight: (height) => { content = height },
    settle: () => act(() => {
      for (const [observer, { report, targets }] of watched) {
        const entries = [...targets]
          .filter((target) => target instanceof HTMLDialogElement)
          .map((target) => ({ target, contentRect: rect(target) }) as unknown as ResizeObserverEntry)
        if (entries.length > 0) report(entries, observer)
      }
    }),
  }
}
