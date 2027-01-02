/** Seeds finished run records through the admin bulk API, so a list can show a run whose start and end lie hours apart. */

import { randomUUID } from 'node:crypto'
import { expect, type APIRequestContext } from './playwright-fixtures'
import { BACKEND_URL } from './config'

/** The id every WAVE gives its built-in Local Environment (REQ-4.7.10). */
export const LOCAL_ENVIRONMENT_ID = '00000000-0000-0000-0000-000000000001'

const HOUR_MS = 60 * 60 * 1000

export interface FinishedRun {
  id: string
  startedAt: string
  endedAt: string
}

/** Run `work` with admin mode on, leaving admin mode as it was found. */
export async function withAdmin<T>(request: APIRequestContext, work: () => Promise<T>): Promise<T> {
  const status = await request.get(`${BACKEND_URL}/admin/status`)
  expect(status.ok(), `GET /admin/status failed: ${status.status()}`).toBeTruthy()
  const wasOn = ((await status.json()) as { enabled?: boolean }).enabled === true
  if (!wasOn) {
    const enabled = await request.post(`${BACKEND_URL}/admin/enable`, { data: { reason: 'E2E run record seed' } })
    expect(enabled.ok(), `POST /admin/enable failed: ${enabled.status()}`).toBeTruthy()
  }
  try {
    return await work()
  } finally {
    if (!wasOn) await request.post(`${BACKEND_URL}/admin/disable`).catch(() => undefined)
  }
}

/** The statuses a run can end with. */
export type FinalStatus = 'passed' | 'failed' | 'stopped' | 'skipped'

/** Store one ended run of a Test, Suite or Regression, passed unless `status` says otherwise, that started `startedHoursAgo` and ended `endedHoursAgo`. */
export async function seedFinishedRun(
  request: APIRequestContext,
  run: { entityType: 'suite' | 'regression' | 'test'; entityId: string; name: string; startedHoursAgo: number; endedHoursAgo: number; status?: FinalStatus },
): Promise<FinishedRun> {
  const now = Date.now()
  const startedAt = new Date(now - run.startedHoursAgo * HOUR_MS).toISOString()
  const endedAt = new Date(now - run.endedHoursAgo * HOUR_MS).toISOString()
  const id = randomUUID()
  const entity = {
    id,
    name: run.name,
    entity_type: run.entityType,
    entity_id: run.entityId,
    environment_id: LOCAL_ENVIRONMENT_ID,
    status: run.status ?? 'passed',
    progress: 100,
    started_at: startedAt,
    updated_at: endedAt,
    ended_at: endedAt,
    duration: (run.startedHoursAgo - run.endedHoursAgo) * 3600,
    triggered_by: 'dev',
    tests_total: 1,
    tests_selected: 1,
  }
  await withAdmin(request, async () => {
    const resp = await request.post(`${BACKEND_URL}/admin/bulk/executions`, {
      data: { operations: [{ op: 'add', entity }] },
    })
    expect(resp.ok(), `POST /admin/bulk/executions failed: ${resp.status()} ${await resp.text()}`).toBeTruthy()
  })
  return { id, startedAt, endedAt }
}

/** Clear every Environment but the built-in Local with the admin reset (REQ-4.7.10). */
export async function adminResetEnvironments(request: APIRequestContext): Promise<void> {
  await withAdmin(request, async () => {
    const resp = await request.post(`${BACKEND_URL}/admin/reset`, {
      data: { confirm: true, scope: ['environments'] },
    })
    expect(resp.ok(), `POST /admin/reset failed: ${resp.status()} ${await resp.text()}`).toBeTruthy()
  })
}
