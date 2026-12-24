/** Counted noun: '1 tag', '3 tags'; pass the plural when it is not the noun plus 's'. */
export function pluralize(count: number, noun: string, plural = `${noun}s`): string {
  const label = count === 1 ? noun : plural
  return `${count} ${label}`
}

/** A counted noun with thousands separators: "1 file", "12,007 lines". */
export function countText(count: number, noun: string): string {
  const label = count === 1 ? noun : `${noun}s`
  return `${count.toLocaleString('en-US')} ${label}`
}
