/**
 * Executions API Client
 *
 * REQ-5.2.1.40: Execution history screen
 *
 * Fetches execution data from the backend API and transforms it
 * for the ExecutionsPage component.
 */

import type {
  Execution,
  ExecutionStatus,
  ExecutionType,
  ExecutionApiResponse,
  ExecutionsApiPagination,
  ExecutionsApiResult,
  FetchExecutionsParams,
  HistoricalTestCanvasResponse,
} from './types'
import { apiClient } from '@/lib/api'
import { toSnakeCase } from '@/lib/string-case'
import { formatDuration } from '@/lib/format-duration'
import type { LogCounts, LogEntry, LogFilter } from '@/types/console'

/**
 * Fetch executions from the API with optional filters
 */
export async function fetchExecutions(params?: FetchExecutionsParams): Promise<ExecutionsApiResult> {
  const queryParams = new URLSearchParams()
  if (params?.page) queryParams.set('page', params.page.toString())
  if (params?.per_page) queryParams.set('per_page', params.per_page.toString())
  if (params?.search) queryParams.set('search', params.search)
  if (params?.status && params.status.length > 0) queryParams.set('status', params.status.join(','))
  if (params?.type && params.type.length > 0) queryParams.set('type', params.type.join(','))
  if (params?.triggered_by && params.triggered_by.length > 0) queryParams.set('triggered_by', params.triggered_by.join(','))
  if (params?.from_date) queryParams.set('from_date', params.from_date)
  if (params?.to_date) queryParams.set('to_date', params.to_date)
  // Executions endpoint uses 'sort' and 'order' params (not sort_by/sort_order)
  // Convert camelCase to snake_case for backend (e.g., startedAt -> started_at)
  if (params?.sort_by) queryParams.set('sort', toSnakeCase(params.sort_by))
  if (params?.sort_order) queryParams.set('order', params.sort_order)

  const path = `/executions${queryParams.toString() ? '?' + queryParams.toString() : ''}`
  const response = await apiClient.get<ExecutionApiResponse[], ExecutionsApiPagination>(path)
  return { success: true, data: response.data, pagination: response.pagination! }
}

/**
 * Fetch unique triggered_by values for the User filter
 */
export async function fetchExecutionUsers(): Promise<string[]> {
  const response = await apiClient.get<string[]>('/executions/users')
  return response.data
}

/**
 * Fetch a single execution by ID
 */
export async function fetchExecution(executionId: string): Promise<{ success: boolean; data: ExecutionApiResponse }> {
  const response = await apiClient.get<ExecutionApiResponse>(`/executions/${executionId}`)
  return { success: true, data: response.data }
}

/**
 * Fetch the Historical Test Canvas payload for a specific test run.
 * Returns the painted-snapshot data (workflow, per-block states,
 * variables masked, per-run logs slice, timings / status) the
 * `/executions/history/:runId` page needs to render. The `run_id` is
 * opaque and unique per test run - for a regression where the same
 * test_id appears in two suites, each suite's run has its own run_id
 * and therefore its own history page.
 */
export async function getHistoricalTestRun(
  runId: string,
): Promise<HistoricalTestCanvasResponse> {
  const response = await apiClient.get<HistoricalTestCanvasResponse>(
    `/executions/history/${runId}`,
  )
  return response.data
}

/**
 * Stop a running execution.
 *
 * Accepts an optional mode: 'immediate' (default) stops at the next safe
 * point without running finalizers; 'finalize' lets any running finalizers
 * complete before stopping.
 */
export async function stopExecution(
  executionId: string,
  options: { mode?: 'immediate' | 'finalize' } = {},
): Promise<void> {
  const query = options.mode ? `?mode=${options.mode}` : ''
  await apiClient.put(`/executions/${executionId}/stop${query}`)
}

/**
 * Delete an execution permanently
 *
 * Only terminal executions (passed, failed, stopped) can be deleted.
 * Running or paused executions must be stopped first.
 */
export async function deleteExecution(executionId: string): Promise<void> {
  await apiClient.delete(`/executions/${executionId}`)
}

export interface StartExecutionPair {
  suiteId: string
  testId: string
}

export interface StartExecutionParams {
  type: string
  id: string
  environmentId: string
  selectedTests?: string[] | StartExecutionPair[]
}

function toStartBody(params: StartExecutionParams): Record<string, unknown> {
  const body: Record<string, unknown> = {
    type: params.type,
    id: params.id,
    environment_id: params.environmentId,
  }
  if (params.selectedTests !== undefined) {
    body.selected_tests = serializeSelectedTests(params.selectedTests)
  }
  return body
}

/** `selectedTests` holds test IDs for a suite and suite and test pairs for a regression; it is not valid for a test. */
export async function startExecution(params: StartExecutionParams): Promise<{ id: string }> {
  const response = await apiClient.post<{ id: string }>('/executions', toStartBody(params))
  return { id: response.data.id }
}

/** Rejects with the refusal a start would get, and starts nothing. */
export async function checkExecution(params: StartExecutionParams): Promise<void> {
  await apiClient.post('/executions/check', toStartBody(params))
}

/** Whether any run goes: a run of a list, of the Workbench, or one that is paused. */
export async function fetchRunInProgress(): Promise<boolean> {
  const response = await apiClient.get<{ in_progress: boolean }>('/executions/in-progress')
  return response.data.in_progress
}

function serializeSelectedTests(
  selected: string[] | StartExecutionPair[]
): string[] | Array<{ suite_id: string; test_id: string }> {
  const first = selected[0]
  if (typeof first === 'string') {
    return selected as string[]
  }
  return (selected as StartExecutionPair[]).map((p) => ({
    suite_id: p.suiteId,
    test_id: p.testId,
  }))
}

/**
 * Map API status to frontend ExecutionStatus type
 */
function mapStatus(apiStatus: string): ExecutionStatus {
  switch (apiStatus.toLowerCase()) {
    case 'running':
      return 'running'
    case 'passed':
      return 'passed'
    case 'failed':
      return 'failed'
    case 'stopped':
      return 'stopped'
    case 'skipped':
      return 'skipped'
    default:
      // Unknown status: surface it as the server's value rather than
      // silently claiming the run is still running.
      return apiStatus.toLowerCase() as ExecutionStatus
  }
}

/**
 * Map API type to frontend ExecutionType type
 */
function mapType(typeValue: string): ExecutionType {
  switch (typeValue.toLowerCase()) {
    case 'test':
      return 'test'
    case 'suite':
      return 'suite'
    case 'regression':
      return 'regression'
    default:
      return 'test'
  }
}


/**
 * Transform API response to Execution type for the component
 */
export function transformApiExecution(apiExecution: ExecutionApiResponse): Execution {
  return {
    id: apiExecution.id,
    name: apiExecution.name,
    type: mapType(apiExecution.entity_type),
    status: mapStatus(apiExecution.status),
    triggeredBy: apiExecution.triggered_by,
    startedAt: apiExecution.started_at,
    duration: apiExecution.duration,
    durationFormatted: formatDuration(apiExecution.duration),
    entityId: apiExecution.entity_id,
  }
}

export interface ExecutionLogsQuery extends LogFilter {
  /** The place Clear console left; 0 at first. */
  from: number
  /** The `prev_cursor` of the page after the one asked for; the newest page without it. */
  before?: string
  /** At most 1000. */
  limit: number
}

export interface ExecutionLogsPage extends LogCounts {
  entries: LogEntry[]
  prev_cursor: string | null
}

/** Reads a filtered page of a run's log, newest first, with the counts of every line. */
export async function getExecutionLogs(executionId: string, query: ExecutionLogsQuery): Promise<ExecutionLogsPage> {
  const params = new URLSearchParams({
    level: query.level,
    errors_only: String(query.errorsOnly),
    system_logs: String(query.systemLogs),
    from: String(query.from),
    limit: String(query.limit),
  })
  if (query.before !== undefined) params.set('before', query.before)
  const response = await apiClient.get<ExecutionLogsPage>(`/executions/${executionId}/logs?${params.toString()}`)
  return response.data
}
