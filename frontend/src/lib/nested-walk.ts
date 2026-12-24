/** Walks over nested data on a stack of their own, so no depth ends them. */

const NOTHING_INSIDE: readonly never[] = []

/** For an item with nothing inside it. */
export function nothingInside(): readonly never[] {
  return NOTHING_INSIDE
}

/** Every item, each before the items inside it, in list order; `inside` is asked once the caller is done with the item. */
export function* nestedItems<T>(roots: Iterable<T>, inside: (item: T) => Iterable<T>): Generator<T, void, void> {
  const open = [roots[Symbol.iterator]()]
  while (open.length > 0) {
    const step = open[open.length - 1].next()
    if (step.done) {
      open.pop()
    } else {
      yield step.value
      open.push(inside(step.value)[Symbol.iterator]())
    }
  }
}

/** The result of `root`, each item combined from the results of the items inside it, innermost first. */
export function foldNested<T, R>(
  root: T,
  inside: (item: T) => readonly T[],
  combine: (item: T, results: R[]) => R,
): R {
  const open = [{ item: root, inner: inside(root), results: [] as R[] }]
  for (;;) {
    const top = open[open.length - 1]
    if (top.results.length < top.inner.length) {
      const item = top.inner[top.results.length]
      open.push({ item, inner: inside(item), results: [] })
      continue
    }
    open.pop()
    const result = combine(top.item, top.results)
    if (open.length === 0) return result
    open[open.length - 1].results.push(result)
  }
}

/** The value with `value` written at a place of lists and records, copying only along the way. */
export function withValueAt(root: unknown, place: readonly string[], value: unknown): unknown {
  const holders: unknown[] = []
  let current = root
  for (const key of place) {
    holders.push(current)
    current = Array.isArray(current) ? current[Number(key)] : (current as Record<string, unknown>)[key]
  }
  let written = value
  for (let level = place.length - 1; level >= 0; level -= 1) {
    const holder = holders[level]
    if (Array.isArray(holder)) {
      const copy = holder.slice()
      copy[Number(place[level])] = written
      written = copy
    } else {
      written = { ...(holder as Record<string, unknown>), [place[level]]: written }
    }
  }
  return written
}
