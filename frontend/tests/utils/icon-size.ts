// The square an icon button is drawn at, read from its classes: the design system's sizes are plain classes.

const STEP_PX = 4

/** The side of the button in px; fails when its classes ask for two sizes or for the padding of a worded button. */
export function iconButtonSize(button: HTMLElement): number {
  const classes = Array.from(button.classList)
  const worded = classes.filter((name) => /^btn-(sm|md|lg)$/.test(name))
  if (worded.length > 0) throw new Error(`The button takes the size of a worded button: ${worded.join(' ')}`)
  const heights = classes.flatMap((name) => /^(?:h|size)-(\d+)$/.exec(name)?.[1] ?? [])
  const widths = classes.flatMap((name) => /^(?:w|size)-(\d+)$/.exec(name)?.[1] ?? [])
  const sides = new Set([...heights, ...widths])
  if (sides.size !== 1) throw new Error(`The button asks for ${sides.size} sizes: ${button.className}`)
  return Number([...sides][0]) * STEP_PX
}
