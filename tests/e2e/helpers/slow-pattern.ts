/** A regular expression that matches slowly, and a probe that WAVE answers other requests while it does. */

import { BACKEND_URL } from './config'

/** Its time doubles with each letter `a` before a character it does not match. */
export const SLOW_PATTERN = '(a+)+$'

/** Letters whose match takes some seconds and then ends by itself. */
export const FINISHING_LETTERS = 27

/** Letters whose match only a Stop or a Timeout ends. */
export const OUTLASTING_LETTERS = 36

/** What the slowest finishing match takes at the least, so a probe during it means something. */
export const SLOW_MATCH_MS = 1_500

const ANSWER_LIMIT_MS = 1_000
const PROBE_EVERY_MS = 100

export function slowText(letters: number): string {
  return `${'a'.repeat(letters)}!`
}

/** Run `work` while another request goes to WAVE ten times a second; fails as soon as one takes a second. */
export async function answersWhile<T>(work: () => Promise<T>): Promise<T> {
  let fail: (reason: Error) => void = () => undefined
  const unanswered = new Promise<never>((_resolve, reject) => {
    fail = reject
  })
  const ask = async (): Promise<void> => {
    const response = await fetch(`${BACKEND_URL}/health`, { signal: AbortSignal.timeout(ANSWER_LIMIT_MS) }).catch(
      () => null,
    )
    if (!response?.ok) fail(new Error('another request got no answer in under 1 second while the pattern matched'))
  }
  const timer = setInterval(() => void ask(), PROBE_EVERY_MS)
  try {
    return await Promise.race([work(), unanswered])
  } finally {
    clearInterval(timer)
  }
}
