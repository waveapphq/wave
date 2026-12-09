/** Functions Library sheet: 25 per page, footer strip, skeleton first read (REQ-5.2.1.38). */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { act } from 'react'

const listFunctionsMock = vi.fn()
const listFunctionTagsMock = vi.fn()

vi.mock('@/features/functions/api/functions-api', () => ({
  listFunctions: (...args: unknown[]) => listFunctionsMock(...args),
  listFunctionTags: () => listFunctionTagsMock(),
  createFunction: vi.fn(),
  getFunction: vi.fn(),
  deleteFunction: vi.fn(),
  getDependents: vi.fn(),
  batchCreateFunctions: vi.fn(),
  batchDeleteFunctions: vi.fn(),
  exportFunction: vi.fn(),
  exportFunctionsBatch: vi.fn(),
  importFunctions: vi.fn(),
  runScopedFunction: vi.fn(),
}))

import { FunctionsLibraryModal } from '@/features/functions/library/functions-library-modal'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'

const EMPTY_COPY = 'No published Functions yet. Build one in the canvas, then Publish it.'
const FILTERED_EMPTY_COPY = 'No Functions match these filters.'
const REFINE_LINE = '60 Functions - refine your search to narrow down'

interface ListParams {
  page?: number
  per_page?: number
  search?: string
  tags?: string[]
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

// 60 Functions in server order; only Fn 55 carries the tag "rare".
const LIBRARY = Array.from({ length: 60 }, (_, index) => ({
  id: `fn-${pad(index + 1)}`,
  name: `Fn ${pad(index + 1)}`,
  description: '',
  tags: index + 1 === 55 ? ['common', 'rare'] : ['common'],
  created_at: '',
  updated_at: '',
}))

function serverAnswer(params: ListParams = {}, library = LIBRARY) {
  const needle = (params.search ?? '').toLowerCase()
  const matches = library
    .filter((fn) => fn.name.toLowerCase().includes(needle))
    .filter((fn) => (params.tags ?? []).every((tag) => fn.tags.includes(tag)))
  const page = params.page ?? 1
  const perPage = params.per_page ?? 25
  return {
    functions: matches.slice((page - 1) * perPage, page * perPage),
    pagination: { page, per_page: perPage, total: matches.length, total_pages: Math.ceil(matches.length / perPage) },
  }
}

function calls(): ListParams[] {
  return listFunctionsMock.mock.calls.map(([params]) => (params ?? {}) as ListParams)
}

function cardNames(): string[] {
  return within(screen.getByTestId('functions-library-grid'))
    .queryAllByText(/^Fn \d\d$/)
    .map((card) => card.textContent ?? '')
}

/** Puts the grid `fromBottom` px above its bottom and fires the scroll the browser would. */
function scrollGrid(fromBottom: number) {
  const grid = screen.getByTestId('functions-library-grid')
  Object.defineProperty(grid, 'scrollHeight', { value: 2000, configurable: true })
  Object.defineProperty(grid, 'clientHeight', { value: 400, configurable: true })
  Object.defineProperty(grid, 'scrollTop', { value: 2000 - 400 - fromBottom, configurable: true })
  fireEvent.scroll(grid)
}

function sheet(): HTMLElement {
  return screen.getByRole('dialog', { name: 'Functions Library' })
}

/** The footer pill, found by its text: a polite status line. */
function loadingPill(): HTMLElement | null {
  return within(sheet()).queryByText('Loading…')?.closest('[role="status"]') ?? null
}

/** The first-read skeleton cards: the app's Skeleton, counted once per card. */
function skeletonCards(): Element[] {
  return [...sheet().querySelectorAll('.skeleton')].filter((el) => el.parentElement?.closest('.skeleton') == null)
}

function busyBody(): Element | null {
  return sheet().querySelector('[aria-busy="true"]:not(button)')
}

async function openLibrary() {
  render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
  await screen.findByText('Fn 01')
}

beforeEach(() => {
  listFunctionsMock.mockReset()
  listFunctionsMock.mockImplementation(async (params?: ListParams) => serverAnswer(params))
  listFunctionTagsMock.mockReset()
  listFunctionTagsMock.mockResolvedValue(['archived', 'common', 'rare'])
})

afterEach(async () => {
  await act(async () => {
    await Promise.resolve()
  })
})

describe('Functions Library - pages of 25 (REQ-5.2.1.38)', () => {
  it('reads the first 25 Functions on open', async () => {
    await openLibrary()

    expect(calls()[0]).toEqual(expect.objectContaining({ page: 1, per_page: 25 }))
    expect(cardNames()).toHaveLength(25)
    expect(cardNames().at(-1)).toBe('Fn 25')
  })

  it('reads the next 25 when the grid is scrolled within 100 px of its bottom, and appends them', async () => {
    await openLibrary()
    expect(cardNames()).toHaveLength(25)

    scrollGrid(150)
    expect(calls()).toHaveLength(1)
    scrollGrid(50)

    await waitFor(() => expect(cardNames()).toHaveLength(50))
    expect(calls()[1]).toEqual(expect.objectContaining({ page: 2, per_page: 25 }))
    expect(cardNames().slice(24, 26)).toEqual(['Fn 25', 'Fn 26'])
  })

  it('loads every Function past the first hundred and stops when all are loaded', async () => {
    const big = Array.from({ length: 130 }, (_, index) => ({ ...LIBRARY[0], id: `big-${index}`, name: `Fn ${pad(index % 100)}` }))
    listFunctionsMock.mockImplementation(async (params?: ListParams) => serverAnswer(params, big))
    await openLibrary()
    expect(calls()[0]).toEqual(expect.objectContaining({ page: 1, per_page: 25 }))

    for (const loaded of [50, 75, 100, 125, 130]) {
      scrollGrid(0)
      await waitFor(() => expect(cardNames()).toHaveLength(loaded))
    }
    scrollGrid(0)

    expect(calls()).toHaveLength(6)
    expect(calls().map((params) => params.page)).toEqual([1, 2, 3, 4, 5, 6])
  })

  it('drops the answer to a page read that a newer search replaced', async () => {
    let answerPageTwo: (value: ReturnType<typeof serverAnswer>) => void = () => {}
    listFunctionsMock.mockImplementation((params: ListParams = {}) => {
      if (params.page === 2 && !params.search) {
        return new Promise((resolve) => {
          answerPageTwo = resolve
        })
      }
      return Promise.resolve(serverAnswer(params))
    })
    const user = userEvent.setup()
    await openLibrary()
    expect(cardNames()).toHaveLength(25)

    scrollGrid(0)
    await waitFor(() => expect(calls()).toHaveLength(2))
    await user.type(screen.getByPlaceholderText(/search/i), 'Fn 0')
    await waitFor(() => expect(cardNames()).toEqual(['Fn 01', 'Fn 02', 'Fn 03', 'Fn 04', 'Fn 05', 'Fn 06', 'Fn 07', 'Fn 08', 'Fn 09']))

    await act(async () => {
      answerPageTwo(serverAnswer({ page: 2, per_page: 25 }))
    })

    expect(cardNames()).toHaveLength(9)
    expect(screen.queryByText('Fn 26')).not.toBeInTheDocument()
  })

  it('a search restarts at page 1 and goes to the server', async () => {
    const user = userEvent.setup()
    await openLibrary()
    scrollGrid(0)
    await waitFor(() => expect(cardNames()).toHaveLength(50))

    await user.type(screen.getByPlaceholderText(/search/i), 'Fn 5')

    await waitFor(() => expect(cardNames()).toHaveLength(10))
    expect(calls().at(-1)).toEqual(expect.objectContaining({ page: 1, per_page: 25, search: 'Fn 5' }))
  })

  it('picked tags go to the server, restart at page 1 and find a Function past the first page', async () => {
    const user = userEvent.setup()
    await openLibrary()
    expect(screen.queryByText('Fn 55')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /tags/i }))
    await user.click(await screen.findByRole('option', { name: 'rare' }))

    await waitFor(() => expect(calls().at(-1)).toEqual(expect.objectContaining({ page: 1, per_page: 25, tags: ['rare'] })))
    await waitFor(() => expect(cardNames()).toEqual(['Fn 55']))
  })

  it('lists every tag of the library, not only those of the loaded page', async () => {
    const user = userEvent.setup()
    await openLibrary()

    await user.click(screen.getByRole('button', { name: /tags/i }))

    const options = within(await screen.findByRole('listbox')).getAllByRole('option')
    expect(options.map((option) => option.textContent)).toEqual(['archived', 'common', 'rare'])
  })

  it('no Function matching the picked tags shows the filtered-empty copy', async () => {
    const user = userEvent.setup()
    await openLibrary()

    await user.click(screen.getByRole('button', { name: /tags/i }))
    await user.click(await screen.findByRole('option', { name: 'archived' }))

    expect(await screen.findByText(FILTERED_EMPTY_COPY)).toBeInTheDocument()
    expect(screen.queryByText(EMPTY_COPY)).not.toBeInTheDocument()
  })

  it('a library change restarts at page 1 and keeps the search and the tags', async () => {
    const user = userEvent.setup()
    await openLibrary()
    await user.click(screen.getByRole('button', { name: /tags/i }))
    await user.click(await screen.findByRole('option', { name: 'common' }))
    await user.keyboard('{Escape}')
    await user.type(screen.getByPlaceholderText(/search/i), 'Fn')
    await waitFor(() =>
      expect(calls().at(-1)).toEqual(expect.objectContaining({ page: 1, search: 'Fn', tags: ['common'] })),
    )
    scrollGrid(0)
    await waitFor(() => expect(cardNames()).toHaveLength(50))
    const before = calls().length

    act(() => {
      useWorkflowStore.getState().bumpFunctionLibraryRevision()
    })

    await waitFor(() => expect(calls().length).toBeGreaterThan(before))
    expect(calls().at(-1)).toEqual(expect.objectContaining({ page: 1, per_page: 25, search: 'Fn', tags: ['common'] }))
    await waitFor(() => expect(cardNames()).toHaveLength(25))
  })
})

describe('Functions Library - footer strip (REQ-5.2.1.38)', () => {
  it('shows the refine line while more Functions remain than are loaded', async () => {
    await openLibrary()

    expect(within(sheet()).getByText(REFINE_LINE)).toBeInTheDocument()
  })

  it('shows the Loading pill as a polite status while the next page loads', async () => {
    let answerPageTwo: (value: ReturnType<typeof serverAnswer>) => void = () => {}
    listFunctionsMock.mockImplementation((params: ListParams = {}) => {
      if (params.page === 2) {
        return new Promise((resolve) => {
          answerPageTwo = resolve
        })
      }
      return Promise.resolve(serverAnswer(params))
    })
    await openLibrary()
    expect(loadingPill()).toBeNull()

    scrollGrid(0)

    await waitFor(() => expect(loadingPill()).not.toBeNull())
    expect(loadingPill()).toHaveAttribute('aria-live', 'polite')
    expect(loadingPill()).toHaveTextContent(/^Loading…$/)
    await act(async () => {
      answerPageTwo(serverAnswer({ page: 2, per_page: 25 }))
    })
    await waitFor(() => expect(loadingPill()).toBeNull())
    expect(cardNames()).toHaveLength(50)
  })

  it('shows neither the pill nor the refine line once every Function is loaded', async () => {
    await openLibrary()
    expect(within(sheet()).getByText(REFINE_LINE)).toBeInTheDocument()

    scrollGrid(0)
    await waitFor(() => expect(cardNames()).toHaveLength(50))
    scrollGrid(0)
    await waitFor(() => expect(cardNames()).toHaveLength(60))

    expect(within(sheet()).queryByText(REFINE_LINE)).not.toBeInTheDocument()
    expect(loadingPill()).toBeNull()
  })

  it('shows no refine line when one page holds the whole library', async () => {
    listFunctionsMock.mockImplementation(async (params?: ListParams) => serverAnswer(params, LIBRARY.slice(0, 4)))
    await openLibrary()

    expect(within(sheet()).queryByText(/refine your search to narrow down/)).not.toBeInTheDocument()
    expect(loadingPill()).toBeNull()
  })
})

describe('Functions Library - first read (REQ-5.2.1.38)', () => {
  it('shows 12 skeleton cards and a busy body, and no empty copy, while the first read runs', async () => {
    let answer: (value: ReturnType<typeof serverAnswer>) => void = () => {}
    listFunctionsMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve
        }),
    )
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    expect(listFunctionsMock).toHaveBeenCalledTimes(1)

    expect(screen.queryByText(EMPTY_COPY)).not.toBeInTheDocument()
    expect(skeletonCards()).toHaveLength(12)
    for (const card of skeletonCards()) expect(card).toHaveAttribute('aria-hidden', 'true')
    expect(busyBody()).not.toBeNull()

    await act(async () => {
      answer(serverAnswer({ page: 1, per_page: 25 }))
    })

    expect(await screen.findByText('Fn 01')).toBeInTheDocument()
    expect(skeletonCards()).toHaveLength(0)
    expect(busyBody()).toBeNull()
  })

  it('shows the empty copy only after a first read that found no Functions', async () => {
    let answer: (value: ReturnType<typeof serverAnswer>) => void = () => {}
    listFunctionsMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve
        }),
    )
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    expect(screen.queryByText(EMPTY_COPY)).not.toBeInTheDocument()

    await act(async () => {
      answer(serverAnswer({ page: 1, per_page: 25 }, []))
    })

    expect(await screen.findByText(EMPTY_COPY)).toBeInTheDocument()
    expect(skeletonCards()).toHaveLength(0)
    expect(busyBody()).toBeNull()
  })
})
