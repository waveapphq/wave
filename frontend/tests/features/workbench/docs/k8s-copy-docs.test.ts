// @vitest-environment node

/** K8s Copy details page tests (REQ-3.4.3.12; K8SEXEC-4). */

import { describe, it, expect } from 'vitest'
import {
  getControlMetadata,
  getControlChangelog,
  getControlDetails,
  getControlLatestVersion,
} from '@/features/workbench/docs/_loader'

const ID = 'k8s-copy'

const BEHAVIOR_DIRECTION =
  '- Direction says which way the file moves. From Pod copies out of the pod onto the WAVE host, To Pod copies from the WAVE host into the pod'

const BEHAVIOR_ARTIFACTS =
  "- The path outside the pod is the run's artifacts. An `artifact://` path followed by a relative path lands in the run's artifact directory, and an absolute or relative path also resolves where the block runs: a relative path starts at the home folder of the user the WAVE server runs as on WAVE, and at the SSH user's home folder on the remote host inside a Remote Execution body. There is no upload from the browser, so a push takes a file an earlier block in the same test wrote"

const BEHAVIOR_TO_POD_LIMIT =
  '- To Pod carries no size limit, because the files it copies come from the WAVE host'

const SOURCE_PATH_LINE =
  '- **Source Path**: What to copy: the path inside the pod with Direction From Pod, the path on the WAVE host with To Pod (required)'

const TARGET_PATH_LINE =
  '- **Target Path**: Where to put it: the path on the WAVE host with Direction From Pod, the path inside the pod with To Pod (required)'

function details(): string {
  return getControlDetails(ID, getControlLatestVersion(ID)) ?? ''
}

function lines(): string[] {
  return details().split('\n')
}

describe('K8s Copy documentation: the WAVE host', () => {
  it('keeps 1.0.0 as the only version', () => {
    expect(getControlLatestVersion(ID)).toBe('1.0.0')
    expect(getControlMetadata(ID)!.versions.map((v) => v.version)).toEqual(['1.0.0'])
  })

  it('names the WAVE host in the description', () => {
    expect(getControlMetadata(ID)!.description).toBe(
      'Copy files and directories between a pod and the WAVE host, in either direction',
    )
  })

  it('names the path outside the pod in the changelog', () => {
    const changelog = getControlChangelog(ID, '1.0.0')

    expect(changelog).toContain(
      'The path outside the pod is an artifact path or an absolute or relative path where the block runs',
    )
  })

  it('opens the page with the WAVE host', () => {
    expect(lines().find((line) => line.startsWith('The K8s Copy plugin copies'))).toBe(
      'The K8s Copy plugin copies files and directories between a pod and the WAVE host, over the same exec channel K8s Exec uses, through the K8s Session a K8s Connect block produced. It covers what `kubectl cp` covers, and like kubectl it moves the files with tar.',
    )
  })

  it('says which way Direction moves the file, between the pod and the WAVE host', () => {
    expect(lines()).toContain(BEHAVIOR_DIRECTION)
  })

  it('says the path outside the pod is the run\'s artifacts', () => {
    expect(lines()).toContain(BEHAVIOR_ARTIFACTS)
  })

  it('says To Pod copies come from the WAVE host', () => {
    expect(lines()).toContain(BEHAVIOR_TO_POD_LIMIT)
  })

  it('names the path on the WAVE host on the Source Path and Target Path lines', () => {
    expect(lines()).toContain(SOURCE_PATH_LINE)
    expect(lines()).toContain(TARGET_PATH_LINE)
  })

  it('says WAVE side nowhere on the page', () => {
    const changelog = getControlChangelog(ID, '1.0.0').join('\n')

    expect(`${getControlMetadata(ID)!.description}\n${changelog}\n${details()}`).not.toContain('WAVE side')
  })
})
