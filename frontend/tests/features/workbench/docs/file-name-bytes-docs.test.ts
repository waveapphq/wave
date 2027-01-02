// @vitest-environment node

/** SFTP, File I/O and K8s Copy help pages: how a name that is not UTF-8 shows and reads back (REQ-4.6.9). */

import { describe, it, expect } from 'vitest'
import {
  getControlDetails,
  getControlLatestVersion,
  getControlMetadata,
} from '@/features/workbench/docs/_loader'

const NAME_BYTE_LINE = String.raw`A file name byte that is not UTF-8 shows as \xNN (for example caf\xe9.txt), and a path that holds \xNN reaches that file.`

const bodyLines = (id: string): string[] =>
  (getControlDetails(id, getControlLatestVersion(id)) ?? '').split('\n').map((line) => line.replace(/^- /, '').trim())

describe.each(['sftp', 'file-io', 'k8s-copy'])('%s help page', (id) => {
  it('states how a file name that is not UTF-8 shows and reads back', () => {
    expect(bodyLines(id).length).toBeGreaterThan(1)
    expect(bodyLines(id)).toContain(NAME_BYTE_LINE)
  })

  it('keeps a single 1.0.0 version entry', () => {
    expect(getControlMetadata(id)!.versions.map((v) => v.version)).toEqual(['1.0.0'])
  })
})
