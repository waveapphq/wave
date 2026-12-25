// @vitest-environment node

/** HTTP Client details page tests (REQ-3.4.3.12, REQ-5.1.6). */

import { describe, it, expect } from 'vitest'
import { getControlDetails, getControlLatestVersion, getControlMetadata } from '@/features/workbench/docs/_loader'

const ID = 'http-client'

const TLS_LINES = [
  '- **CA Certificate**: Custom CA certificate (file path, `testdata://` or `artifact://` file, variable reference, or PEM string); a relative path starts at the home folder of the account the block runs as. When set, it is the only certificate this block trusts',
  '- **Client Certificate**: Client certificate for mutual TLS (file path, `testdata://` or `artifact://` file, variable reference, or PEM string); a relative path starts at the home folder of the account the block runs as',
  '- **Client Key**: Private key for the client certificate (file path, `testdata://` or `artifact://` file, or PEM string); a relative path starts at the home folder of the account the block runs as',
]

function lines(): string[] {
  return (getControlDetails(ID, getControlLatestVersion(ID)) ?? '').split('\n')
}

describe('HTTP Client documentation: TLS paths', () => {
  it('keeps 1.0.0 as the only version', () => {
    expect(getControlMetadata(ID)!.versions.map((v) => v.version)).toEqual(['1.0.0'])
  })

  it('says where a relative CA Certificate, Client Certificate and Client Key path starts, in that order', () => {
    const all = lines()
    const ca = all.findIndex((line) => line.startsWith('- **CA Certificate**:'))

    expect(ca).toBeGreaterThan(-1)
    expect(all.slice(ca, ca + 3)).toEqual(TLS_LINES)
  })
})
