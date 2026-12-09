/** Hold an editor's background check requests, so a spec decides when their answers arrive. */

import type { Page, Route } from '../../../helpers/playwright-fixtures'

export interface HeldChecks {
  /** The text each held check request carried, oldest first. */
  texts: () => string[]
  /** Let every held request through, and every later one. */
  release: () => Promise<void>
  /** Stop holding. */
  done: () => Promise<void>
}

/** Hold every POST to the check route ending in `path`; `textOf` reads the checked text from its body. */
export async function holdChecks(
  page: Page,
  path: string,
  textOf: (body: Record<string, unknown>) => string,
): Promise<HeldChecks> {
  const held: Array<{ route: Route; text: string }> = []
  let open = false
  const pattern = `**${path}`
  const handler = async (route: Route): Promise<void> => {
    const request = route.request()
    if (open || request.method() !== 'POST') {
      await route.continue()
      return
    }
    held.push({ route, text: textOf(request.postDataJSON() as Record<string, unknown>) })
  }
  await page.route(pattern, handler)
  return {
    texts: () => held.map((entry) => entry.text),
    release: async () => {
      open = true
      for (const entry of held.splice(0)) {
        // The editor drops a check it no longer needs; its request is then gone.
        await entry.route.continue().catch(() => undefined)
      }
    },
    done: () => page.unroute(pattern, handler),
  }
}
