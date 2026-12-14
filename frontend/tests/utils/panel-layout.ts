// A small flex layout for react-resizable-panels in jsdom: sizes, offsets and size reports.

import { act, fireEvent } from '@testing-library/react'
import { vi } from 'vitest'

const SEPARATOR_SIZE = 1

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

const isGroup = (element: Element): boolean => element.hasAttribute('data-group')
const isHorizontal = (group: HTMLElement): boolean => group.style.flexDirection !== 'column'

/** The size of each child of a group along the group's direction. */
function sizesAlong(group: HTMLElement, total: number): Map<Element, number> {
  const children = Array.from(group.children) as HTMLElement[]
  const panels = children.filter((child) => child.hasAttribute('data-panel'))
  const fixed = panels.filter((panel) => panel.style.flexBasis.endsWith('px') && panel.style.flexGrow === '')
  const fixedSize = fixed.reduce((sum, panel) => sum + Number.parseFloat(panel.style.flexBasis), 0)
  const free = total - (children.length - panels.length) * SEPARATOR_SIZE - fixedSize
  const growing = panels.filter((panel) => !fixed.includes(panel))
  const grow = (panel: HTMLElement) => Number.parseFloat(panel.style.flexGrow || '1')
  const growTotal = growing.reduce((sum, panel) => sum + grow(panel), 0)
  return new Map(
    children.map((child) => {
      if (!panels.includes(child)) return [child, SEPARATOR_SIZE]
      if (fixed.includes(child)) return [child, Number.parseFloat(child.style.flexBasis)]
      // Browsers lay out in steps of 1/64 px.
      return [child, Math.round(((free * grow(child)) / growTotal) * 64) / 64]
    }),
  )
}

export interface PanelLayout {
  /** Gives the panels a new width, as a smaller window or an opened palette does. */
  setWidth: (width: number) => Promise<void>
  setHeight: (height: number) => Promise<void>
  /** Reports every changed size to its observers until nothing changes any more. */
  settle: () => Promise<void>
  /** Drags a resize handle by so many pixels, with real pointer events. */
  drag: (handle: HTMLElement, delta: { x?: number; y?: number }) => Promise<void>
}

/** Lays out every panel group in the page inside the given area. */
export function installPanelLayout(area: { width: number; height: number }): PanelLayout {
  const size = { ...area }
  const observers = new Set<{ targets: Map<Element, string>; callback: ResizeObserverCallback; self: ResizeObserver }>()

  function rectOf(element: Element): Rect {
    const parent = element.parentElement
    if (!parent || element === document.body) return { x: 0, y: 0, ...size }
    const outer = rectOf(parent)
    if (!isGroup(parent)) return outer
    const horizontal = isHorizontal(parent)
    const sizes = sizesAlong(parent, horizontal ? outer.width : outer.height)
    let offset = 0
    for (const child of Array.from(parent.children)) {
      if (child === element) break
      offset += sizes.get(child)!
    }
    const own = sizes.get(element)!
    return horizontal
      ? { x: outer.x + offset, y: outer.y, width: own, height: outer.height }
      : { x: outer.x, y: outer.y + offset, width: outer.width, height: own }
  }

  class LayoutResizeObserver implements ResizeObserver {
    private readonly entry: { targets: Map<Element, string>; callback: ResizeObserverCallback; self: ResizeObserver }
    constructor(callback: ResizeObserverCallback) {
      this.entry = { targets: new Map(), callback, self: this }
      observers.add(this.entry)
    }
    observe(target: Element) {
      if (!this.entry.targets.has(target)) this.entry.targets.set(target, '')
    }
    unobserve(target: Element) {
      this.entry.targets.delete(target)
    }
    disconnect() {
      this.entry.targets.clear()
      observers.delete(this.entry)
    }
  }

  function reportSizes(): boolean {
    let changed = false
    for (const { targets, callback, self } of Array.from(observers)) {
      const entries: ResizeObserverEntry[] = []
      for (const [target, before] of Array.from(targets)) {
        const { width, height } = rectOf(target)
        const now = `${width}x${height}`
        if (now === before) continue
        targets.set(target, now)
        const box = [{ inlineSize: width, blockSize: height }]
        entries.push({
          target,
          contentRect: new DOMRect(0, 0, width, height),
          borderBoxSize: box,
          contentBoxSize: box,
          devicePixelContentBoxSize: box,
        })
      }
      if (entries.length === 0) continue
      changed = true
      callback(entries, self)
    }
    return changed
  }

  vi.stubGlobal('ResizeObserver', LayoutResizeObserver)
  vi.stubGlobal('DOMRect', class {
    constructor(public x = 0, public y = 0, public width = 0, public height = 0) {}
    get left() { return this.x }
    get top() { return this.y }
    get right() { return this.x + this.width }
    get bottom() { return this.y + this.height }
  })
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return rectOf(this).width
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return rectOf(this).height
  })
  vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
    return rectOf(this).x
  })
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
    return rectOf(this).y
  })
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const { x, y, width, height } = rectOf(this)
    return new DOMRect(x, y, width, height)
  })

  async function settle() {
    for (let round = 0; round < 30; round += 1) {
      let changed = false
      await act(async () => {
        changed = reportSizes()
        await new Promise((resolve) => requestAnimationFrame(resolve))
      })
      if (!changed) return
    }
    throw new Error('The panel sizes never came to rest')
  }

  return {
    settle,
    async setWidth(width) {
      size.width = width
      await settle()
    },
    async setHeight(height) {
      size.height = height
      await settle()
    },
    async drag(handle, { x = 0, y = 0 }) {
      const { left, top, width, height } = handle.getBoundingClientRect()
      const from = { clientX: left + width / 2, clientY: top + height / 2 }
      const to = { clientX: from.clientX + x, clientY: from.clientY + y }
      const mouse = { pointerId: 1, pointerType: 'mouse', bubbles: true, cancelable: true }
      fireEvent.pointerDown(handle, { ...mouse, ...from, button: 0, buttons: 1 })
      fireEvent.pointerMove(handle, { ...mouse, ...to, buttons: 1 })
      await settle()
      fireEvent.pointerUp(handle, { ...mouse, ...to, button: 0, buttons: 0 })
      await settle()
    },
  }
}
