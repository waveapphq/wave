// @vitest-environment node

/** The Block pages say WAVE host for the machine and WAVE server for the program (REQ-3.4.1.18). */

import { describe, expect, it } from 'vitest'
import {
  getControlDetails,
  getControlLatestVersion,
  getControlMetadata,
} from '@/features/workbench/docs/_loader'

const HOST_PAGES = [
  'shell-exec',
  'shell-script',
  'python',
  'ping',
  'netcat',
  'opensearch',
  'helm-status',
  'helm-rollback',
  'helm-test',
  'helm-uninstall',
  'helm-install',
  'helm-upgrade',
]

/** What is said of the program: whose user and environment a script gets, and what answers the editor. */
const PROGRAM = [
  /WAVE server's own user/g,
  /WAVE server's environment/g,
  /the user the WAVE server runs as/g,
  /Editor completion asks the WAVE server/g,
  /script editor come from the WAVE server/g,
]

function pageOf(id: string): string {
  const version = getControlLatestVersion(id)
  return `${JSON.stringify(getControlMetadata(id))}\n${getControlDetails(id, version)}`
}

/** The sentences of a page that call the machine the WAVE server. */
function wrongSentences(id: string): string[] {
  const rest = PROGRAM.reduce((text, said) => text.replace(said, ''), pageOf(id))
  return (rest.match(/[^.]*WAVE server[^.]*/g) ?? []).map((sentence) => `${id}: ${sentence.trim()}`)
}

describe('Block pages: the WAVE host', () => {
  it('no page calls the machine the WAVE server', () => {
    for (const id of HOST_PAGES) expect(pageOf(id).length).toBeGreaterThan(200)

    expect(HOST_PAGES.flatMap(wrongSentences)).toEqual([])
  })

  it('the pages of the Blocks that run on it name the WAVE host', () => {
    const pages = ['shell-exec', 'shell-script', 'python', 'ping', 'netcat']

    expect(pages.filter((id) => !pageOf(id).includes('WAVE host'))).toEqual([])
  })
})
