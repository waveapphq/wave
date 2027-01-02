/** Answers the API client by method and path, so a test pins the call and not the function that makes it. */

import { vi } from 'vitest'
import { createApiError } from '@/services/api-client/errors'

type Answer = (body: unknown) => unknown

export interface ApiCall {
  method: string
  path: string
  body: unknown
}

export interface MissingPicks {
  entity?: boolean
  environment?: boolean
  suites?: Array<{ suite_id: string; deleted: boolean }>
  tests?: Array<{ suite_id: string | null; test_id: string; deleted: boolean }>
}

const answers = new Map<string, { answer: Answer; pagination?: object }>()
const calls: ApiCall[] = []

function request(method: string) {
  return vi.fn(async (path: string, body?: unknown) => {
    calls.push({ method, path, body })
    const route = answers.get(`${method} ${path}`) ?? answers.get(`${method} ${path.split('?')[0]}`)
    if (!route) throw refusal(404, `No answer is set for ${method} ${path}`)
    return { data: await route.answer(body), pagination: route.pagination }
  })
}

/** What `vi.mock('@/lib/api')` gives in place of the module. */
export const fakeApiModule = {
  getApiBaseUrl: () => 'http://localhost:8000',
  apiClient: {
    get: request('GET'),
    post: request('POST'),
    put: request('PUT'),
    patch: request('PATCH'),
    delete: request('DELETE'),
  },
}

/** Sets the answer of one route, such as `GET /tests`, for any query it is asked with; it may throw a refusal. */
export function answerApi(route: string, answer: Answer): void {
  answers.set(route, { answer })
}

/** Sets the one page of a list. */
export function answerApiList(route: string, rows: unknown[]): void {
  const pagination = { total: rows.length, page: 1, per_page: 25, total_pages: 1 }
  answers.set(route, { answer: () => rows, pagination })
}

/** The calls of one route so far, with any query, oldest first. */
export function apiCalls(route: string): ApiCall[] {
  return calls.filter((call) => `${call.method} ${call.path.split('?')[0]}` === route)
}

export function resetFakeApi(): void {
  answers.clear()
  calls.length = 0
}

/** The error the API client raises for a refusal, with what the server names as gone. */
export function refusal(status: number, message: string, missing?: MissingPicks): Error {
  const error = createApiError({ type: status === 404 ? 'not_found' : 'client', status, message })
  if (!missing) return error
  const details = { missing: { entity: false, environment: false, suites: [], tests: [], ...missing } }
  return Object.assign(error, { details })
}
