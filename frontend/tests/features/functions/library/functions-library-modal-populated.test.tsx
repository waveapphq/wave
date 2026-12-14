/**
 * Tests for the populated `FunctionsLibraryModal` (FN-LC-6..8).
 *
 * Covers concerns NOT covered by the existing
 * `functions-library-modal.test.tsx` (which exercises the modal
 * shell). Here we exercise the live population branch:
 *
 *   - Search filtering against the populated list
 *   - Tag popover multi-select, any picked tag matches (REQ-5.2.1.36), applied by the server (LIB-PAGE-3)
 *   - Filtered-empty body copy ("No Functions match these filters.")
 *   - Filter-clear affordance visibility rules
 *   - Card grid CSS shape (responsive `auto-fill, minmax(220px, 1fr)`)
 *
 * The store is mocked at the module boundary so the modal renders against
 * deterministic fixture data without touching the real backend.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { act } from 'react'

// API mock returning a deterministic list of Functions.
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

const NO_RESULTS_COPY = 'No Functions match these filters.'
// The shared server-search wait: the library searches once typing stops.
const SEARCH_WAIT_MS = 300
const EMPTY_LIBRARY_COPY =
  'No published Functions yet. Build one in the canvas, then Publish it.'


const SAMPLE = [
  { id: '1', name: 'Greet User', description: 'Greet a user', tags: ['demo', 'greet'], created_at: '', updated_at: '' },
  { id: '2', name: 'Send Email', description: 'Send an email', tags: ['mail'], created_at: '', updated_at: '' },
  { id: '3', name: 'Charge Card', description: 'Charge a credit card', tags: ['mail', 'payment'], created_at: '', updated_at: '' },
  { id: '4', name: 'Refund', description: 'Refund a charge', tags: ['payment'], created_at: '', updated_at: '' },
]


interface ListParams {
  page?: number
  per_page?: number
  search?: string
  search_in?: string[]
  tags?: string[]
}

// The server's search and tag filter: a case-insensitive substring of the fields named in search_in, any tag named.
function serverAnswer(params?: ListParams) {
  const needle = (params?.search ?? '').toLowerCase()
  const fields = params?.search_in ?? ['name']
  const functions = SAMPLE.filter((fn) => {
    if (!needle) return true
    const texts = [
      ...(fields.includes('name') ? [fn.name] : []),
      ...(fields.includes('description') ? [fn.description] : []),
      ...(fields.includes('tags') ? fn.tags : []),
    ]
    return texts.some((text) => text.toLowerCase().includes(needle))
  }).filter((fn) => !params?.tags?.length || params.tags.some((tag) => fn.tags.includes(tag)))
  const page = params?.page ?? 1
  const perPage = params?.per_page ?? 25
  return {
    functions: functions.slice((page - 1) * perPage, page * perPage),
    pagination: { page, per_page: perPage, total: functions.length, total_pages: Math.ceil(functions.length / perPage) },
  }
}

const ALL_TAGS = ['demo', 'greet', 'mail', 'payment']


beforeEach(() => {
  listFunctionsMock.mockReset()
  listFunctionsMock.mockImplementation(async (params?: ListParams) => serverAnswer(params))
  listFunctionTagsMock.mockReset()
  listFunctionTagsMock.mockResolvedValue(ALL_TAGS)
})

// Flush any pending state updates from the listFunctions effect so the
// listFunctionsMock.then() that calls setAllFunctions lands inside act().
afterEach(async () => {
  await act(async () => {
    await Promise.resolve()
  })
  vi.useRealTimers()
})

/** From a loaded library on: the clock stands still, so a test types and then lets the search wait pass. */
function holdTheClock() {
  vi.useFakeTimers()
  return userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
}

/** Lets `ms` of the search wait pass and flushes the answers that land meanwhile. */
async function letWaitPass(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

/** The calls that searched: a catalog read carries no search text. */
function searchCalls(): ListParams[] {
  return listFunctionsMock.mock.calls.map(([params]) => params as ListParams).filter((params) => params?.search !== undefined)
}


describe('FunctionsLibraryModal - populated grid', () => {
  it('renders one card per Function returned by the API', async () => {
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    expect(await screen.findByText('Greet User')).toBeInTheDocument()
    expect(screen.getByText('Send Email')).toBeInTheDocument()
    expect(screen.getByText('Charge Card')).toBeInTheDocument()
    expect(screen.getByText('Refund')).toBeInTheDocument()
  })

  it('does NOT render the empty-state copy when the library has items', async () => {
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    expect(await screen.findByText('Greet User')).toBeInTheDocument()
    expect(screen.queryByText(EMPTY_LIBRARY_COPY)).not.toBeInTheDocument()
  })

  it('lays out cards in a responsive grid (auto-fill, minmax(220px, 1fr))', async () => {
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    const grid = await screen.findByTestId('functions-library-grid')
    const style = (grid as HTMLElement).getAttribute('style') ?? ''
    expect(style).toMatch(/grid-template-columns/)
    expect(style).toMatch(/auto-fill/)
    expect(style).toMatch(/minmax\(220px, 1fr\)/)
    // Sanity: the grid sits inside the library window.
    expect(screen.getByRole('dialog', { name: 'Functions Library' })).toContainElement(grid)
  })
})


describe('FunctionsLibraryModal - search filtering', () => {
  it('filters cards by name (case-insensitive substring)', async () => {
    const user = userEvent.setup()
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    const search = screen.getByPlaceholderText(/search/i)
    await user.type(search, 'EMAIL')
    await waitFor(() => expect(screen.queryByText('Greet User')).not.toBeInTheDocument())
    expect(screen.getByText('Send Email')).toBeInTheDocument()
    expect(screen.queryByText('Charge Card')).not.toBeInTheDocument()
  })

  it('is the shared search box: its icon, and a clear button that brings every card back (REQ-5.2.1.7)', async () => {
    const user = userEvent.setup()
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    const library = within(screen.getByRole('dialog', { name: 'Functions Library' }))
    const search = screen.getByPlaceholderText('Search Functions…')
    expect(library.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument()
    await user.type(search, 'EMAIL')
    await waitFor(() => expect(screen.queryByText('Greet User')).not.toBeInTheDocument())

    expect(library.getByRole('searchbox', { name: 'Search Functions' })).toBe(search)
    expect(search.parentElement!.querySelector('[data-search-icon]')).toBeInTheDocument()
    await user.click(library.getByRole('button', { name: 'Clear search' }))

    expect(search).toHaveValue('')
    expect(search).toHaveFocus()
    expect(await screen.findByText('Greet User')).toBeInTheDocument()
  })

  it('shows the filtered-empty body copy when no card matches the search', async () => {
    const user = userEvent.setup()
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    const search = screen.getByPlaceholderText(/search/i)
    await user.type(search, 'definitely-not-a-name')
    expect(await screen.findByText(NO_RESULTS_COPY)).toBeInTheDocument()
  })

  it('reads the empty line through a polite live region that is there before the list empties', async () => {
    const user = userEvent.setup()
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    // The empty line's region, apart from the footer's loading status region.
    const regions = () =>
      [...document.querySelectorAll('[aria-live="polite"]')].filter((el) => el.closest('[role="status"]') == null)
    expect(regions()).toHaveLength(1)
    const region = regions()[0]
    expect(region).toBeEmptyDOMElement()
    expect(region).toHaveClass('sr-only')

    await user.type(screen.getByPlaceholderText(/search/i), 'definitely-not-a-name')

    await waitFor(() => expect(region).toHaveTextContent(new RegExp(`^${NO_RESULTS_COPY}$`)))
    expect(region).toBe(screen.getByText(NO_RESULTS_COPY))
    expect(region).not.toHaveClass('sr-only')
    expect(screen.queryByTestId('functions-library-grid')).not.toBeInTheDocument()
  })

  it('sends the search to the server over name, description and tags (CANVAS-205)', async () => {
    const user = userEvent.setup()
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    await user.type(screen.getByPlaceholderText(/search/i), ' credit ')
    await waitFor(() =>
      expect(listFunctionsMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          page: 1,
          per_page: 25,
          search: 'credit',
          search_in: ['name', 'description', 'tags'],
        }),
      ),
    )
  })

  it('finds a card by a word only its description holds', async () => {
    const user = userEvent.setup()
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    await user.type(screen.getByPlaceholderText(/search/i), 'CREDIT')
    await waitFor(() => expect(screen.queryByText('Greet User')).not.toBeInTheDocument())
    expect(screen.getByText('Charge Card')).toBeInTheDocument()
    expect(screen.queryByText('Refund')).not.toBeInTheDocument()
  })

  it('finds cards by a word only one of their tags holds', async () => {
    const user = userEvent.setup()
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    await user.type(screen.getByPlaceholderText(/search/i), 'Payment')
    await waitFor(() => expect(screen.queryByText('Send Email')).not.toBeInTheDocument())
    expect(screen.getByText('Charge Card')).toBeInTheDocument()
    expect(screen.getByText('Refund')).toBeInTheDocument()
    expect(screen.queryByText('Greet User')).not.toBeInTheDocument()
  })

  it('keeps every library tag in the Tags list while a search narrows the cards', async () => {
    const user = userEvent.setup()
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    await user.type(screen.getByPlaceholderText(/search/i), 'credit')
    await waitFor(() => expect(screen.queryByText('Greet User')).not.toBeInTheDocument())
    await openTagsPopover(user)
    const options = within(await screen.findByRole('listbox')).getAllByRole('option')
    expect(options.map((option) => option.textContent)).toEqual(['demo', 'greet', 'mail', 'payment'])
  })

  it('never lets the answer to an older search replace the newer one', async () => {
    let answerFirst: (value: ReturnType<typeof serverAnswer>) => void = () => {}
    listFunctionsMock.mockImplementation((params?: ListParams) => {
      if (params?.search === 'c') {
        return new Promise((resolve) => {
          answerFirst = resolve
        })
      }
      return Promise.resolve(serverAnswer(params))
    })
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    const user = holdTheClock()
    const search = screen.getByPlaceholderText(/search/i)
    await user.type(search, 'c')
    await letWaitPass(SEARCH_WAIT_MS)
    await user.type(search, 'r')
    await letWaitPass(SEARCH_WAIT_MS)
    expect(searchCalls().map((params) => params.search)).toEqual(['c', 'cr'])
    expect(screen.queryByText('Greet User')).not.toBeInTheDocument()
    await act(async () => {
      answerFirst(serverAnswer())
    })
    expect(screen.queryByText('Greet User')).not.toBeInTheDocument()
    expect(screen.getByText('Charge Card')).toBeInTheDocument()
  })

  it('a failure of an older search never shows the error over the newer answer', async () => {
    let failFirst: (reason: Error) => void = () => {}
    listFunctionsMock.mockImplementation((params?: ListParams) => {
      if (params?.search === 'c') {
        return new Promise((_resolve, reject) => {
          failFirst = reject
        })
      }
      return Promise.resolve(serverAnswer(params))
    })
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    const user = holdTheClock()
    const search = screen.getByPlaceholderText(/search/i)
    await user.type(search, 'c')
    await letWaitPass(SEARCH_WAIT_MS)
    await user.type(search, 'r')
    await letWaitPass(SEARCH_WAIT_MS)
    expect(searchCalls().map((params) => params.search)).toEqual(['c', 'cr'])
    expect(screen.queryByText('Greet User')).not.toBeInTheDocument()
    await act(async () => {
      failFirst(new Error('network down'))
    })
    expect(screen.queryByTestId('functions-library-error')).not.toBeInTheDocument()
    expect(screen.getByText('Charge Card')).toBeInTheDocument()
  })

  it('asks the server once per pause in typing, with the whole text typed', async () => {
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    const user = holdTheClock()
    const search = screen.getByPlaceholderText(/search/i)

    await user.type(search, 'credit')
    await letWaitPass(SEARCH_WAIT_MS - 1)
    expect(searchCalls()).toEqual([])
    await letWaitPass(1)
    expect(searchCalls()).toEqual([
      expect.objectContaining({ page: 1, per_page: 25, search: 'credit', search_in: ['name', 'description', 'tags'] }),
    ])

    await user.type(search, ' card')
    await letWaitPass(SEARCH_WAIT_MS)
    expect(searchCalls().map((params) => params.search)).toEqual(['credit', 'credit card'])
    expect(screen.getByText('Charge Card')).toBeInTheDocument()
    expect(screen.queryByText('Refund')).not.toBeInTheDocument()
  })

  it('keeps the cards it shows while a typed search waits for its pause and for its answer', async () => {
    let answerSearch: (value: ReturnType<typeof serverAnswer>) => void = () => {}
    listFunctionsMock.mockImplementation((params?: ListParams) => {
      if (params?.search === 'credit') {
        return new Promise((resolve) => {
          answerSearch = resolve
        })
      }
      return Promise.resolve(serverAnswer(params))
    })
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    const sheet = screen.getByRole('dialog', { name: 'Functions Library' })
    const shownCards = () =>
      ['Greet User', 'Send Email', 'Charge Card', 'Refund'].filter(
        (name) => within(sheet).queryByText(name) !== null,
      )
    const skeletons = () => sheet.querySelectorAll('.skeleton')
    const busyBody = () => sheet.querySelector('[aria-busy="true"]:not(button)')
    expect(shownCards()).toHaveLength(4)
    expect(skeletons()).toHaveLength(0)
    expect(busyBody()).toBeNull()
    const user = holdTheClock()

    await user.type(screen.getByPlaceholderText(/search/i), 'credit')
    await letWaitPass(SEARCH_WAIT_MS - 1)

    expect(searchCalls()).toEqual([])
    expect(shownCards()).toEqual(['Greet User', 'Send Email', 'Charge Card', 'Refund'])
    expect(skeletons()).toHaveLength(0)
    expect(busyBody()).toBeNull()

    await letWaitPass(1)

    expect(searchCalls().map((params) => params.search)).toEqual(['credit'])
    expect(shownCards()).toEqual(['Greet User', 'Send Email', 'Charge Card', 'Refund'])
    expect(screen.getByTestId('functions-library-grid')).toBeInTheDocument()
    expect(skeletons()).toHaveLength(0)
    expect(busyBody()).toBeNull()

    await act(async () => {
      answerSearch(serverAnswer({ page: 1, per_page: 25, search: 'credit', search_in: ['name', 'description', 'tags'] }))
    })

    expect(shownCards()).toEqual(['Charge Card'])
  })

  it('Clear Filters drops a search still waiting for typing to stop', async () => {
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    const user = holdTheClock()

    await user.type(screen.getByPlaceholderText(/search/i), 'credit')
    await user.click(screen.getByRole('button', { name: 'Clear Filters' }))
    await letWaitPass(SEARCH_WAIT_MS)

    expect(searchCalls()).toEqual([])
    expect(screen.getByText('Greet User')).toBeInTheDocument()
  })

  it('a failed search shows the error state, and Try Again runs the search again', async () => {
    listFunctionsMock.mockImplementation(async (params?: ListParams) => {
      if (params?.search) throw new Error('network down')
      return serverAnswer(params)
    })
    const user = userEvent.setup()
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    await user.type(screen.getByPlaceholderText(/search/i), 'credit')
    expect(await screen.findByTestId('functions-library-error')).toBeInTheDocument()

    listFunctionsMock.mockImplementation(async (params?: ListParams) => serverAnswer(params))
    await user.click(screen.getByRole('button', { name: 'Try Again' }))
    expect(await screen.findByText('Charge Card')).toBeInTheDocument()
    expect(screen.queryByTestId('functions-library-error')).not.toBeInTheDocument()
    expect(screen.queryByText('Greet User')).not.toBeInTheDocument()
  })

  it('a failed seeded search no longer shows the error once the seed is cleared', async () => {
    listFunctionsMock.mockImplementation(async (params?: ListParams) => {
      if (params?.search) throw new Error('network down')
      return serverAnswer(params)
    })
    const { rerender } = render(
      <FunctionsLibraryModal isOpen={true} onClose={() => {}} initialSearch="credit" />,
    )
    expect(await screen.findByTestId('functions-library-error')).toBeInTheDocument()

    rerender(<FunctionsLibraryModal isOpen={true} onClose={() => {}} initialSearch="" />)
    expect(await screen.findByText('Greet User')).toBeInTheDocument()
    expect(screen.queryByTestId('functions-library-error')).not.toBeInTheDocument()
  })
})


async function openTagsPopover(user: ReturnType<typeof userEvent.setup>) {
  const trigger = screen.getByRole('button', { name: /tags/i })
  await user.click(trigger)
}


describe('FunctionsLibraryModal - tag popover (multi-select, any tag)', () => {
  it('shows a single Tags popover trigger (not a chip strip)', async () => {
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    const triggers = screen.getAllByRole('button', { name: /tags/i })
    // Exactly one trigger button labeled `Tags ▾` (per FN-LC-7).
    expect(triggers).toHaveLength(1)
  })

  it('filters cards to those carrying ANY selected tag (REQ-5.2.1.36)', async () => {
    const user = userEvent.setup()
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    await openTagsPopover(user)
    // The popover hosts one entry per tag in the library.
    const mail = await screen.findByRole('option', { name: /mail/i })
    const payment = await screen.findByRole('option', { name: /payment/i })
    await user.click(mail)
    await user.click(payment)
    // Every card that carries 'mail' or 'payment' stays; Greet User carries neither.
    expect(screen.queryByText('Greet User')).not.toBeInTheDocument()
    expect(screen.getByText('Send Email')).toBeInTheDocument()
    expect(screen.getByText('Charge Card')).toBeInTheDocument()
    expect(screen.getByText('Refund')).toBeInTheDocument()
  })

  it('the trigger reads "1 tag" for one selected tag and "2 tags" for two', async () => {
    const user = userEvent.setup()
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    await openTagsPopover(user)
    const mail = await screen.findByRole('option', { name: /mail/i })
    const payment = await screen.findByRole('option', { name: /payment/i })
    const trigger = screen.getByRole('button', { name: /tags/i })

    await user.click(mail)
    expect(trigger).toHaveTextContent(/^1 tag$/)

    await user.click(payment)
    expect(trigger).toHaveTextContent(/^2 tags$/)
  })

  it('shows the filtered-empty body copy when no card matches both the search and a selected tag', async () => {
    const user = userEvent.setup()
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    await user.type(screen.getByPlaceholderText(/search/i), 'Refund')
    await openTagsPopover(user)
    const greet = await screen.findByRole('option', { name: /greet/i })
    await user.click(greet)
    expect(await screen.findByText(NO_RESULTS_COPY)).toBeInTheDocument()
  })
})


describe('FunctionsLibraryModal - tag popover chosen state', () => {
  it('cmdk supplies the listbox role and the list declares no aria-multiselectable', async () => {
    const user = userEvent.setup()
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    await openTagsPopover(user)

    const list = await screen.findByRole('listbox')
    expect(list).toHaveAttribute('role', 'listbox')
    expect(list).not.toHaveAttribute('aria-multiselectable')
  })

  it('chosen tags are exposed as checked and unchosen as unchecked', async () => {
    const user = userEvent.setup()
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    await openTagsPopover(user)

    // 'payment' is last in the sorted tag list, never where cmdk parks its cursor.
    const payment = await screen.findByRole('option', { name: /payment/i })
    expect(payment).toHaveAttribute('aria-checked', 'false')
    expect(payment).toHaveAttribute('data-state', 'unchecked')

    await user.click(payment)

    const chosen = await screen.findByRole('option', { name: /payment/i })
    expect(chosen).toHaveAttribute('aria-checked', 'true')
    expect(chosen).toHaveAttribute('data-state', 'checked')
    expect(screen.getByRole('option', { name: /demo/i })).toHaveAttribute(
      'aria-checked',
      'false',
    )
  })

  it('every chosen tag is checked when several are chosen', async () => {
    const user = userEvent.setup()
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    await openTagsPopover(user)

    await user.click(await screen.findByRole('option', { name: /mail/i }))
    await user.click(await screen.findByRole('option', { name: /payment/i }))

    expect(screen.getByRole('option', { name: /mail/i })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('option', { name: /payment/i })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('option', { name: /demo/i })).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByRole('option', { name: /greet/i })).toHaveAttribute('aria-checked', 'false')
  })

  it('the checked marker follows the chosen tag, not the keyboard cursor', async () => {
    const user = userEvent.setup()
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    await openTagsPopover(user)
    await user.click(await screen.findByRole('option', { name: /payment/i }))
    // Park the cursor on a row that is NOT chosen.
    await user.hover(screen.getByRole('option', { name: /demo/i }))

    const cursorRows = () =>
      screen.getAllByRole('option').filter((o) => o.getAttribute('aria-selected') === 'true')

    expect(cursorRows()).toHaveLength(1)
    expect(cursorRows()[0]).toHaveAccessibleName('demo')
    expect(cursorRows()[0]).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByRole('option', { name: /payment/i })).toHaveAttribute(
      'aria-checked',
      'true',
    )
  })

  it('the check icon marks the chosen tag and no other', async () => {
    const user = userEvent.setup()
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    await openTagsPopover(user)
    await user.click(await screen.findByRole('option', { name: /payment/i }))

    expect(
      within(screen.getByRole('option', { name: /payment/i })).getByTestId('check-icon'),
    ).toBeInTheDocument()
    expect(
      within(screen.getByRole('option', { name: /demo/i })).queryByTestId('check-icon'),
    ).not.toBeInTheDocument()
  })

  it('the visible check and aria-checked always agree', async () => {
    const user = userEvent.setup()
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    await openTagsPopover(user)
    await user.click(await screen.findByRole('option', { name: /mail/i }))

    const pairs = screen
      .getAllByRole('option')
      .map((o) => [
        o.getAttribute('aria-checked'),
        within(o).queryByTestId('check-icon') !== null ? 'true' : 'false',
      ])

    expect(pairs.length).toBeGreaterThan(1)
    for (const [ariaChecked, hasCheck] of pairs) {
      expect(ariaChecked).toBe(hasCheck)
    }
  })
})


describe('FunctionsLibraryModal - Clear Filters affordance', () => {
  it('is HIDDEN when no filters are active', async () => {
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    expect(
      screen.queryByRole('button', { name: /clear filters/i }),
    ).not.toBeInTheDocument()
  })

  it('is SHOWN once a search term is entered', async () => {
    const user = userEvent.setup()
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    await user.type(screen.getByPlaceholderText(/search/i), 'mail')
    expect(
      await screen.findByRole('button', { name: /clear filters/i }),
    ).toBeInTheDocument()
  })

  it('resets search + tag selections back to empty when clicked', async () => {
    const user = userEvent.setup()
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    const search = screen.getByPlaceholderText(/search/i) as HTMLInputElement
    await user.type(search, 'mail')
    await user.click(await screen.findByRole('button', { name: /clear filters/i }))
    expect(search.value).toBe('')
    // All four cards are visible again.
    expect(screen.getByText('Greet User')).toBeInTheDocument()
    expect(screen.getByText('Send Email')).toBeInTheDocument()
    expect(screen.getByText('Charge Card')).toBeInTheDocument()
    expect(screen.getByText('Refund')).toBeInTheDocument()
  })
})


describe('FunctionsLibraryModal - empty library', () => {
  it('shows the empty-library copy when the API returns zero Functions', async () => {
    listFunctionsMock.mockResolvedValue({
      functions: [],
      pagination: { page: 1, per_page: 50, total: 0, total_pages: 0 },
    })
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    expect(await screen.findByText(EMPTY_LIBRARY_COPY)).toBeInTheDocument()
  })

  it('does NOT show Clear Filters when the library itself is empty', async () => {
    listFunctionsMock.mockResolvedValue({
      functions: [],
      pagination: { page: 1, per_page: 50, total: 0, total_pages: 0 },
    })
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText(EMPTY_LIBRARY_COPY)
    expect(
      screen.queryByRole('button', { name: /clear filters/i }),
    ).not.toBeInTheDocument()
  })
})


describe('FunctionsLibraryModal - Refresh button', () => {
  it('marks the button busy and re-fetches the catalog when clicked', async () => {
    const user = userEvent.setup()
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    // First fetch from the open effect.
    expect(listFunctionsMock).toHaveBeenCalledTimes(1)

    const refresh = screen.getByRole('button', { name: /refresh/i })
    await user.click(refresh)

    // onClick bumps the library revision, which re-fires the listFunctions
    // effect, and flips the spinner flag on (aria-busy + spinning icon).
    expect(refresh).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByTestId('functions-library-refresh-icon')).toHaveAttribute(
      'data-spinning',
      'true',
    )
    expect(listFunctionsMock).toHaveBeenCalledTimes(2)
  })

  it('keeps the icon spinning and the button busy until 400 ms after the click when the reread answers at once', async () => {
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    const user = holdTheClock()
    const refresh = screen.getByRole('button', { name: /refresh/i })
    const icon = screen.getByTestId('functions-library-refresh-icon')

    await user.click(refresh)
    await letWaitPass(0)
    expect(listFunctionsMock).toHaveBeenCalledTimes(2)
    expect(screen.getByText('Greet User')).toBeInTheDocument()

    await letWaitPass(399)
    expect(refresh).toHaveAttribute('aria-busy', 'true')
    expect(icon).toHaveAttribute('data-spinning', 'true')
    await letWaitPass(1)
    expect(refresh).not.toHaveAttribute('aria-busy')
    expect(icon).not.toHaveAttribute('data-spinning')
  })

  it('keeps the icon spinning while the reread runs past 400 ms, and stops it once the reread settles', async () => {
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    let answer: (value: ReturnType<typeof serverAnswer>) => void = () => {}
    listFunctionsMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve
        }),
    )
    const user = holdTheClock()
    const refresh = screen.getByRole('button', { name: /refresh/i })
    const icon = screen.getByTestId('functions-library-refresh-icon')

    await user.click(refresh)
    expect(listFunctionsMock).toHaveBeenCalledTimes(2)
    await letWaitPass(1000)
    expect(refresh).toHaveAttribute('aria-busy', 'true')
    expect(icon).toHaveAttribute('data-spinning', 'true')

    await act(async () => {
      answer(serverAnswer())
    })
    await letWaitPass(0)
    expect(refresh).not.toHaveAttribute('aria-busy')
    expect(icon).not.toHaveAttribute('data-spinning')
  })

  it('does not start a drag gesture when the Refresh button is clicked', async () => {
    const user = userEvent.setup()
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    const root = screen.getByRole('dialog', { name: /functions library/i })
    const before = root.style.transform
    await user.click(screen.getByRole('button', { name: /refresh/i }))
    // onClick + onPointerDown both stopPropagation, so the modal offset
    // (and therefore the transform) is unchanged by the click.
    expect(root.style.transform).toBe(before)
  })
})


// Sanity: the existing modal-shell concerns (Escape, drag handle, X) keep
// passing once the populated body lands. We do not duplicate them here -
// they live in `functions-library-modal.test.tsx`. But verify the title
// row still works against the populated body.
describe('FunctionsLibraryModal - shell coexistence with populated body', () => {
  it('still renders the title heading when populated', async () => {
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    expect(
      await screen.findByRole('heading', { name: /functions library/i }),
    ).toBeInTheDocument()
    // Wait for the populated body to land so the listFunctions effect's
    // setAllFunctions state update fires inside the test boundary.
    await screen.findByText('Greet User')
  })

  it('keeps a single dialog named "Functions Library"', async () => {
    render(<FunctionsLibraryModal isOpen={true} onClose={() => {}} />)
    await screen.findByText('Greet User')
    const library = screen.getByRole('dialog', { name: /functions library/i })
    expect(within(library).getByText('Greet User')).toBeInTheDocument()
  })
})
