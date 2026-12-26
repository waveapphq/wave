/**
 * useUrlListFilters Tests
 *
 * Shared URL-synchronized list filter state (promoted from the executions
 * and reports list containers): seeds from search params on mount; on
 * change rewrites the URL with page reset and resets the table page.
 */

import { afterEach, describe, it, expect, vi } from 'vitest'
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { createMemoryRouter, MemoryRouter, RouterProvider, useSearchParams } from 'react-router-dom'
import { lazy, Suspense, type ReactNode } from 'react'
import { SearchInput } from '@/components/ui/search-input'
import { useUrlListFilters } from '@/hooks/use-url-list-filters'
import { address, query, renderHookAt, step } from '../utils/address-router'

function wrapperWith(initialEntry: string) {
  return function Wrapper({ children }: Readonly<{ children: ReactNode }>) {
    return <MemoryRouter initialEntries={[initialEntry]}>{children}</MemoryRouter>
  }
}

function renderFiltersHook(initialEntry = '/reports') {
  const setPageInfo = vi.fn()
  const rendered = renderHook(
    () => ({
      hook: useUrlListFilters({ pageSize: 10, setPageInfo }),
      searchParams: useSearchParams()[0],
    }),
    { wrapper: wrapperWith(initialEntry) },
  )
  return { ...rendered, setPageInfo }
}

describe('useUrlListFilters', () => {
  it('defaults to empty filters with an all-time date range', () => {
    const { result } = renderFiltersHook()

    expect(result.current.hook.filters).toEqual({
      search: '',
      status: [],
      type: [],
      user: [],
      dateRange: { kind: 'all-time' },
    })
  })

  it('seeds filters from the URL search params', () => {
    const { result } = renderFiltersHook(
      '/reports?search=night&status=passed,failed&type=suite&user=alice&date=preset:last-7',
    )

    expect(result.current.hook.filters).toEqual({
      search: 'night',
      status: ['passed', 'failed'],
      type: ['suite'],
      user: ['alice'],
      dateRange: { kind: 'preset', preset: 'last-7' },
    })
  })

  it('writes active filters to the URL with a page reset and resets the table page', () => {
    const { result, setPageInfo } = renderFiltersHook()

    act(() => {
      result.current.hook.handleFilterChange({
        search: 'smoke',
        status: ['failed'],
        type: ['suite', 'regression'],
        user: ['bob'],
        dateRange: { kind: 'preset', preset: 'last-30' },
      })
    })

    expect(result.current.hook.filters.search).toBe('smoke')
    const params = result.current.searchParams
    expect(params.get('search')).toBe('smoke')
    expect(params.get('status')).toBe('failed')
    expect(params.get('type')).toBe('suite,regression')
    expect(params.get('user')).toBe('bob')
    expect(params.get('date')).toBe('preset:last-30')
    expect(params.get('page')).toBe('1')
    expect(params.get('pageSize')).toBe('10')

    expect(setPageInfo).toHaveBeenCalledTimes(1)
    const updater = setPageInfo.mock.calls[0][0]
    expect(updater({ currentPage: 4, pageSize: 10, totalItems: 50, totalPages: 5 })).toEqual({
      currentPage: 1,
      pageSize: 10,
      totalItems: 50,
      totalPages: 5,
    })
  })

  it('omits empty filters and the all-time date range from the URL', () => {
    const { result } = renderFiltersHook('/reports?search=old')

    act(() => {
      result.current.hook.handleFilterChange({
        search: '',
        status: [],
        type: [],
        user: [],
        dateRange: { kind: 'all-time' },
      })
    })

    const params = result.current.searchParams
    expect(params.get('search')).toBeNull()
    expect(params.get('status')).toBeNull()
    expect(params.get('type')).toBeNull()
    expect(params.get('user')).toBeNull()
    expect(params.get('date')).toBeNull()
    expect(params.get('page')).toBe('1')
  })

  it('treats a missing dateRange as all-time', () => {
    const { result } = renderFiltersHook()

    act(() => {
      result.current.hook.handleFilterChange({
        search: '',
        status: [],
        type: [],
        user: [],
      })
    })

    expect(result.current.searchParams.get('date')).toBeNull()
  })
})

describe('useUrlListFilters - one change is one step of the address (REQ-5.2.1.50)', () => {
  const NO_FILTERS = { search: '', status: [], type: [], user: [] }

  function openList(entry: string) {
    const setPageInfo = vi.fn()
    return renderHookAt(() => useUrlListFilters({ pageSize: 10, setPageInfo }), entry)
  }

  it('Back undoes the last filter choice and Forward brings it back', async () => {
    const { result, router } = openList('/list?search=night')
    expect(result.current.filters.search).toBe('night')
    act(() => result.current.handleFilterChange({ ...NO_FILTERS, search: 'night', status: ['failed'] }))
    expect(result.current.filters.status).toEqual(['failed'])
    act(() => result.current.handleFilterChange({ ...NO_FILTERS, search: 'night', status: ['failed'], type: ['suite'] }))
    expect(query(router).get('type')).toBe('suite')

    await step(router, -1)
    expect(result.current.filters).toMatchObject({ search: 'night', status: ['failed'], type: [] })
    await step(router, -1)
    expect(address(router)).toBe('/list?search=night')
    expect(result.current.filters).toMatchObject({ search: 'night', status: [], type: [] })
    await step(router, 1)
    expect(result.current.filters).toMatchObject({ search: 'night', status: ['failed'], type: [] })
  })

  it('keeps the parts of the address that are not its own', () => {
    const { result, router } = openList('/list?regressionId=reg-1&session=s-9')
    act(() => result.current.handleFilterChange({ ...NO_FILTERS, search: 'smoke' }))
    expect(query(router).get('search')).toBe('smoke')

    expect(query(router).get('regressionId')).toBe('reg-1')
    expect(query(router).get('session')).toBe('s-9')
  })

  it('follows an address that changes while the list stays open', async () => {
    const { result, router } = openList('/list')
    expect(result.current.filters.search).toBe('')

    await act(() => router.navigate('/list?search=login&date=preset:last-7'))

    expect(result.current.filters).toMatchObject({
      search: 'login',
      dateRange: { kind: 'preset', preset: 'last-7' },
    })
  })
})

describe('useUrlListFilters - a search still waiting when a person leaves the list (REQ-5.2.1.5, REQ-5.2.1.50)', () => {
  const SEARCH_WAIT_MS = 300

  function SearchedList() {
    const { filters, handleFilterChange } = useUrlListFilters({ pageSize: 10 })
    return (
      <SearchInput
        defaultValue={filters.search}
        debounceMs={SEARCH_WAIT_MS}
        onSearch={(search) => handleFilterChange({ ...filters, search })}
      />
    )
  }

  afterEach(() => {
    vi.useRealTimers()
  })

  it('writes nothing to the address of the next page while that page still loads', async () => {
    vi.useFakeTimers()
    let finishLoading: (page: { default: () => ReactNode }) => void = () => undefined
    const NextPage = lazy(
      () => new Promise<{ default: () => ReactNode }>((resolve) => { finishLoading = resolve }),
    )
    const router = createMemoryRouter(
      [
        { path: '/list', element: <Suspense fallback={null}><SearchedList /></Suspense> },
        { path: '/next', element: <Suspense fallback={null}><NextPage /></Suspense> },
      ],
      { initialEntries: ['/list'] },
    )
    render(<RouterProvider router={router} />)
    const search = (text: string) => fireEvent.change(screen.getByRole('searchbox'), { target: { value: text } })
    const wait = () => act(() => vi.advanceTimersByTimeAsync(SEARCH_WAIT_MS))
    search('night')
    await wait()
    expect(query(router).get('search'), 'a search that settles on the list is written').toBe('night')

    search('nightly')
    await act(() => router.navigate('/next?item=7'))
    expect(screen.getByRole('searchbox'), 'the list stays drawn until the next page is loaded').toBeVisible()
    expect(address(router)).toBe('/next?item=7')
    await wait()
    expect(address(router), 'the waiting search leaves the new address alone').toBe('/next?item=7')

    await act(async () => finishLoading({ default: () => <p>Next page</p> }))
    expect(screen.getByText('Next page')).toBeVisible()
    expect(address(router)).toBe('/next?item=7')
  })
})
