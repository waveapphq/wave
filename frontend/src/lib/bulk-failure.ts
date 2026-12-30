/** The message of a mass action that some items refused (REQ-5.2.1.35). */

import { toFailureDetail } from '@/lib/failure-detail'

/** Says what did land, e.g. "2 of 5 artifacts were removed." */
export type LandedSentence = (succeeded: number, total: number) => string

/** What to report, or null when every call in the batch succeeded. */
export function bulkFailureMessage(
  results: readonly PromiseSettledResult<unknown>[],
  landed: LandedSentence,
): string | null {
  const failures = results.filter(
    (result): result is PromiseRejectedResult => result.status === 'rejected',
  )
  if (failures.length === 0) {
    return null
  }
  const reason = toFailureDetail(failures[0].reason).message
  if (failures.length === results.length) {
    return reason
  }
  return `${landed(results.length - failures.length, results.length)} The rest failed: ${reason}`
}

/** An item the server refused in a Mass Action. */
export interface RefusedItem {
  id: string
  name: string
  /** The rejection of its call, or the server's sentence. */
  reason: unknown
}

/** What a list calls its rows, and what the Mass Action did to them. */
export interface MassAction {
  nouns: 'tests' | 'suites' | 'regressions' | 'functions' | 'profiles' | 'environments' | 'executions'
  done: 'deleted' | 'duplicated'
}

/** Runs the action on each ID one after another and goes on after a failure. */
export async function settleInOrder(
  ids: readonly string[],
  action: (id: string) => Promise<unknown>,
): Promise<PromiseSettledResult<unknown>[]> {
  return ids.reduce<Promise<PromiseSettledResult<unknown>[]>>(async (earlier, id) => {
    const results = await earlier
    return [...results, ...(await Promise.allSettled([action(id)]))]
  }, Promise.resolve([]))
}

/** The items whose call was rejected, in their own order. */
export function refusedItems(
  ids: readonly string[],
  results: readonly PromiseSettledResult<unknown>[],
  nameOf: (id: string) => string,
): RefusedItem[] {
  return ids.flatMap((id, index) => {
    const result = results[index]
    return result.status === 'rejected' ? [{ id, name: nameOf(id), reason: result.reason }] : []
  })
}

/** The items a batch answer lists as failed, each by its place in the request. */
export function refusedByIndex(
  ids: readonly string[],
  failed: ReadonlyArray<{ index: number; error: string }>,
  nameOf: (id: string) => string,
): RefusedItem[] {
  return failed.map(({ index, error }) => ({ id: ids[index], name: nameOf(ids[index]), reason: error }))
}

/** The server's reason in the words of a list: no ID and no final period. */
function shortReason({ id, reason }: RefusedItem): string {
  const { message } = toFailureDetail(reason)
  if (/running or paused|it is running|in '(running|paused)' state/.test(message)) return 'running or paused'
  if (message.includes('is in use by')) return 'used by a Test'
  const quoted = `'${id}'`
  const start = message.indexOf(quoted)
  const rest = start === -1 ? '' : message.slice(start + quoted.length).replace(/^[:\s]+/, '')
  return (rest || message).replace(/\.$/, '')
}

/** "2 of 4 suites were deleted. Not deleted: "A", "B" (running or paused)." */
export function refusedItemsMessage(
  refused: readonly RefusedItem[],
  total: number,
  { nouns, done }: MassAction,
): string {
  const namesByReason = new Map<string, string[]>()
  for (const item of refused) {
    const reason = shortReason(item)
    namesByReason.set(reason, [...(namesByReason.get(reason) ?? []), `"${item.name}"`])
  }
  const groups = [...namesByReason].map(([reason, names]) => `${names.join(', ')} (${reason})`)
  return `${total - refused.length} of ${total} ${nouns} were ${done}. Not ${done}: ${groups.join(', ')}.`
}
