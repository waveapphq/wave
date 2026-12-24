import { vi } from 'vitest'

/** Keeps resize lines out of the way of clicks: jsdom puts every box at 0,0, where each click would press the line. */
export function moveSeparatorsAway(): { mockRestore: () => void } {
  const real = Element.prototype.getBoundingClientRect
  return vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.getAttribute('role') !== 'separator') return real.call(this)
    const box = { x: 5000, y: 5000, left: 5000, top: 5000, right: 5001, bottom: 5001, width: 1, height: 1 }
    return { ...box, toJSON: () => box }
  })
}
