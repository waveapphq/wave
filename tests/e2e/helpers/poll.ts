/** Waits for a read to give a value, instead of sleeping between reads. */

import { expect } from './playwright-fixtures'

export interface PollOptions {
  timeout: number
  intervals?: number[]
  message: string
}

/** Calls `read` until it returns something other than undefined, and returns that. */
export async function pollFor<T>(read: () => Promise<T | undefined>, options: PollOptions): Promise<T> {
  let found: T | undefined
  await expect
    .poll(
      async () => {
        found = await read()
        return found !== undefined
      },
      { timeout: options.timeout, intervals: options.intervals, message: options.message },
    )
    .toBe(true)
  return found as T
}
