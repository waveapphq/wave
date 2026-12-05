/** V-K8S-WRITE-CONFLICT: K8s Apply refused as a conflict carries the cluster text once (REQ-5.1.1, REQ-3.4.1.5). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { getLogEntries, type LogEntry } from '../../../helpers/log-reader'
import {
  getActiveSessionId,
  getSessionVariables,
  importValidateAndNavigate,
} from '../../../helpers/fixture-import'
import { finishRun, startRun } from '../../../helpers/k8s-run'
import { seedRun, type SeededRun } from '../../../helpers/k8s-seed'
import { K8S_ADMIN_TOKEN, K8S_CA_PEM, K8S_LIMITED_TOKEN } from '../../../helpers/config'
import {
  appliedLine,
  buildWriteFixture,
  caughtPrefix,
  countOf,
  expectEmptyWrite,
  expectLegStatuses,
  expectLine,
  expectMarkers,
  expectRecorded,
  markerLine,
  recordedLine,
  resultOf,
  SUMMARY_COLUMNS,
  type SessionVariables,
  type WriteLeg,
  type WriteMaterial,
} from './cases-write'

const CONFLICT_MARKER = 'k8s-write-conflict-done'

/** The ConfigMap every leg of the run names. */
const NAME = 'wave-stale-cm'

/** A resourceVersion no live object on the cluster still carries. */
const STALE_VERSION = '1'

/** The apiserver's own sentence for a write whose resourceVersion is out of date. */
const CLUSTER_CONFLICT =
  `Operation cannot be fulfilled on configmaps "${NAME}": the object has been modified;` +
  ' please apply your changes to the latest version and try again'

/** The row WAVE renders for a 409 that carries the cluster's text. */
const REFUSED = `Kubernetes refused the change: ${CLUSTER_CONFLICT}`

const yaml = (lines: readonly string[]): string => [...lines, ''].join('\n')

const staleManifest = (round: string): string =>
  yaml([
    'apiVersion: v1',
    'kind: ConfigMap',
    'metadata:',
    `  name: ${NAME}`,
    `  resourceVersion: "${STALE_VERSION}"`,
    'data:',
    `  round: "${round}"`,
  ])

let run: SeededRun

function material(overrides: Pick<WriteMaterial, 'name' | 'bookend'>): WriteMaterial {
  return {
    adminToken: K8S_ADMIN_TOKEN,
    limitedToken: K8S_LIMITED_TOKEN,
    caCert: K8S_CA_PEM,
    namespace: run.namespace,
    connects: ['admin'],
    ...overrides,
  }
}

function conflictLegs(): WriteLeg[] {
  return [
    {
      key: 'create',
      ids: ['KW-38'],
      what: 'ConfigMap by form, first apply',
      block: 'apply',
      values: {
        define_with: 'form',
        kind: 'ConfigMap',
        name: NAME,
        data: { round: 'one' },
        if_exists: 'update',
        output_format: 'map',
      },
    },
    {
      key: 'stalefail',
      ids: ['KW-36'],
      what: 'a stale resourceVersion under Fail the block',
      block: 'apply',
      guarded: true,
      values: {
        define_with: 'manifest',
        manifest: staleManifest('two'),
        if_exists: 'update',
        output_format: 'map',
      },
    },
    {
      key: 'stalerec',
      ids: ['KW-37'],
      what: 'a stale resourceVersion recorded',
      block: 'apply',
      records: true,
      values: {
        define_with: 'manifest',
        manifest: staleManifest('three'),
        if_exists: 'update',
        output_format: 'map',
        on_error: 'record',
      },
    },
    {
      key: 'reread',
      ids: ['KW-38'],
      what: 'read the ConfigMap back',
      block: 'get',
      resultType: 'map',
      values: {
        resource_type: 'default',
        kind: 'ConfigMap',
        search_by: 'name',
        name: NAME,
        output_format: 'map',
      },
    },
  ]
}

function warnings(entries: readonly LogEntry[]): string[] {
  return entries.filter((entry) => entry.level === 'WARN').map((entry) => entry.message)
}

async function runFixture(
  page: Page,
  fixture: Record<string, unknown>,
): Promise<{ logs: string[]; all: string; vars: SessionVariables }> {
  await importValidateAndNavigate(page, fixture, { injectHttp: true })
  const status = await startRun(page)
  const logs = await finishRun(page, status, CONFLICT_MARKER, 180_000)
  const vars = (await getSessionVariables(page, await getActiveSessionId(page))) as SessionVariables
  return { logs, all: logs.join('\n'), vars }
}

test.describe('K8s Apply: a write the cluster refuses as a conflict', () => {
  test.beforeAll(async ({ request }) => {
    test.setTimeout(180_000)
    run = await seedRun(request, 'minimal')
  })

  test.afterAll(async () => {
    await run?.teardown()
  })

  test('a stale resourceVersion fails with the cluster text once, and the object is left as it was (KW-36, KW-37, KW-38)', async ({
    page,
  }) => {
    test.setTimeout(180_000)
    const legs = conflictLegs()
    const leg = (key: string): WriteLeg => legs.find((entry) => entry.key === key) as WriteLeg
    const fixture = buildWriteFixture(
      legs,
      material({ name: 'K8s Apply Conflict E2E Test', bookend: CONFLICT_MARKER }),
    )
    const { logs, all, vars } = await runFixture(page, fixture)

    await test.step('the first apply created the ConfigMap the conflict legs name', () => {
      expect(countOf(vars, 'create'), `the ConfigMap must exist first.\n${all}`).toBe(1)
      expectLine(logs, appliedLine(1))
    })

    await test.step('KW-36: Fail the block raises the cluster text once behind the prefix', () => {
      expect(
        logs.some((text) => text === `${markerLine(leg('stalefail'))} caught`),
        `the catch branch never ran, so the Block did not fail.\n${all}`,
      ).toBeTruthy()
      const line = logs.find((text) => text.startsWith(caughtPrefix(leg('stalefail')))) ?? ''
      const message = line.slice(caughtPrefix(leg('stalefail')).length)
      expect(message, `the conflict row.\n${all}`).toBe(REFUSED)
      expect(message.split(NAME).length - 1, 'the ConfigMap is named once').toBe(1)
    })

    await test.step('KW-37: Record and continue records the same sentence with reason Conflict', async () => {
      expectRecorded(vars, 'stalerec', { message: REFUSED, reason: 'Conflict' })
      expectEmptyWrite(vars, 'stalerec', SUMMARY_COLUMNS)
      const line = recordedLine('Apply', 'Conflict', REFUSED)
      expect(
        warnings(await getLogEntries(page)).filter((entry) => entry === line).length,
        `expected exactly one WARN line for the recorded conflict.\n${all}`,
      ).toBe(1)
    })

    await test.step('every leg reported its ids and carried the status its case declares', async () => {
      expectMarkers(logs, legs)
      await expectLegStatuses(page, legs)
      await expect(page.locator('[data-testid="workflow-status"]')).toHaveAttribute(
        'data-status',
        'passed',
      )
    })

    await test.step('KW-38: the ConfigMap still holds what its first apply wrote', () => {
      expect(countOf(vars, 'reread'), `the ConfigMap must still exist.\n${all}`).toBe(1)
      const readBack = resultOf(vars, 'reread').value as Record<string, any>
      expect(readBack.data, 'neither refused write reached the object').toEqual({ round: 'one' })
    })
  })
})
