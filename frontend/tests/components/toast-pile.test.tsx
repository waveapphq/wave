// The toast pile: its two groups, limits, replacement, the open stack, the time left and the keyboard (REQ-5.2.1.19).

import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastContainer, ToastProvider, useToast } from '@/components/ui/toast'
import type { ToastOptions, ToastVariant } from '@/lib/toast-options'
import {
  closable,
  closeButton,
  frontToast,
  installToastStyles,
  isSeen,
  lineSeen,
  openToasts,
  pileAtRest,
  timeBar,
  toastTexts,
  toastWith,
} from '../utils/toast-pile'

const LIFE = 5000
/** Longer than any move or fade of the cards. */
const MOVES = 600

let api: ReturnType<typeof useToast>
let removeStyles: () => void

function Page() {
  api = useToast()
  return <button type="button">Elsewhere</button>
}

function show(...toasts: Array<[ToastVariant, string, Partial<ToastOptions>?]>) {
  for (const [variant, message, options] of toasts) {
    act(() => api.toast({ variant, message, ...options }))
  }
}

async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

const pointer = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

/** Puts the pointer on the toasts and lets the cards come to a stand. */
async function openPile(user: ReturnType<typeof pointer>) {
  await user.hover(frontToast())
  await wait(MOVES)
}

async function leavePile(user: ReturnType<typeof pointer>) {
  await user.hover(screen.getByRole('button', { name: 'Elsewhere' }))
}

beforeEach(() => {
  vi.useFakeTimers()
  removeStyles = installToastStyles()
  render(
    <ToastProvider>
      <Page />
      <ToastContainer data-testid="toasts" />
    </ToastProvider>,
  )
})

afterEach(async () => {
  await act(async () => {
    vi.runOnlyPendingTimers()
  })
  cleanup()
  removeStyles()
  vi.useRealTimers()
})

describe('How long a toast stays', () => {
  it.each(['error', 'warning'] as const)('%s: stays until it is closed', async (variant) => {
    const user = pointer()
    show([variant, 'Something is wrong'])
    expect(toastTexts()).toEqual(['Something is wrong'])

    await wait(10 * 60 * 1000)
    expect(toastTexts()).toEqual(['Something is wrong'])

    await user.click(closeButton(toastWith('Something is wrong')))
    expect(openToasts()).toHaveLength(0)
  })

  it.each(['success', 'info'] as const)('%s: closes after 5 seconds, with a bar of the time left', async (variant) => {
    show([variant, 'Saved'])
    expect(openToasts()).toHaveLength(1)

    expect(timeBar(toastWith('Saved'))).toBeInTheDocument()
    expect(timeBar(toastWith('Saved'))).toHaveAttribute('aria-hidden', 'true')
    await wait(LIFE - 100)
    expect(openToasts()).toHaveLength(1)
    await wait(200)
    expect(openToasts()).toHaveLength(0)
  })

  it('an error and a warning have no time bar', () => {
    show(['success', 'Saved'], ['error', 'Run failed'], ['warning', 'No Environment'])
    expect(timeBar(toastWith('Saved'))).toBeInTheDocument()

    expect(timeBar(toastWith('Run failed'))).toBeNull()
    expect(timeBar(toastWith('No Environment'))).toBeNull()
  })

  it('a call that gives its own time is kept to it, also when it takes the place of its last toast', async () => {
    const undone = { id: 'workbench-undo-redo', duration: 3500 }
    show(['info', 'Undone: Add block', undone])
    await wait(3000)
    act(() => {
      api.dismiss(undone.id)
      api.toast({ ...undone, variant: 'info', message: 'Undone: Add block (×2)' })
    })
    expect(toastTexts()).toEqual(['Undone: Add block (×2)'])
    expect(timeBar(toastWith('Undone'))).toBeInTheDocument()

    await wait(3400)
    expect(toastTexts()).toEqual(['Undone: Add block (×2)'])
    await wait(200)
    expect(openToasts()).toHaveLength(0)
  })
})

describe('Groups and limits', () => {
  it('keeps info and success above errors and warnings, each group oldest first', () => {
    show(['error', 'E1'], ['info', 'I1'], ['warning', 'W1'], ['success', 'S1'], ['error', 'E2'])

    expect(toastTexts()).toEqual(['I1', 'S1', 'E1', 'W1', 'E2'])
  })

  it('holds 5 errors and warnings and 5 infos and successes; the oldest info or success goes first in its group', () => {
    show(...[1, 2, 3, 4, 5].map((n) => ['error', `E${n}`] as [ToastVariant, string]))
    show(...[1, 2, 3, 4, 5].map((n) => [n % 2 ? 'info' : 'success', `S${n}`] as [ToastVariant, string]))
    expect(toastTexts()).toEqual(['S1', 'S2', 'S3', 'S4', 'S5', 'E1', 'E2', 'E3', 'E4', 'E5'])

    show(['success', 'S6'])

    expect(toastTexts()).toEqual(['S2', 'S3', 'S4', 'S5', 'S6', 'E1', 'E2', 'E3', 'E4', 'E5'])
  })

  it.each(['error', 'warning'] as const)('a sixth %s pushes out the oldest warning before any error', (variant) => {
    show(['error', 'E1'], ['warning', 'W1'], ['error', 'E2'], ['warning', 'W2'], ['error', 'E3'])
    expect(toastTexts()).toEqual(['E1', 'W1', 'E2', 'W2', 'E3'])

    show([variant, 'Sixth'])

    expect(toastTexts()).toEqual(['E1', 'E2', 'W2', 'E3', 'Sixth'])
  })

  it.each(['error', 'warning'] as const)('a sixth %s pushes out the oldest error when all five are errors', async (variant) => {
    show(...[1, 2, 3, 4, 5].map((n) => ['error', `E${n}`] as [ToastVariant, string]))
    await wait(LIFE * 2)
    expect(toastTexts()).toEqual(['E1', 'E2', 'E3', 'E4', 'E5'])

    show([variant, 'Sixth'])

    expect(toastTexts()).toEqual(['E2', 'E3', 'E4', 'E5', 'Sixth'])
  })
})

describe('A toast that came and left at once', () => {
  it('draws no card and leaves the open toasts alone', async () => {
    show(['success', 'Saved'], ['error', 'Run failed'])
    act(() => {
      api.toast({ id: 'brief', variant: 'info', message: 'Undone: Add block' })
      api.dismiss('brief')
    })
    expect(screen.queryByText('Undone: Add block')).not.toBeInTheDocument()
    expect(toastTexts()).toEqual(['Saved', 'Run failed'])
    await wait(MOVES)
    expect(toastTexts()).toEqual(['Saved', 'Run failed'])
  })
})

describe('The same error or warning again', () => {
  it.each([
    ['error', 'alert'],
    ['warning', 'status'],
  ] as const)('replaces its open %s: the new one comes in at the bottom of the stack', async (variant, role) => {
    const again: [ToastVariant, string, Partial<ToastOptions>] = [variant, 'Server refused', { title: 'Save failed' }]
    show(again, ['error', 'Another one'], ['success', 'Saved'])
    expect(toastTexts()).toEqual(['Saved', 'Server refused', 'Another one'])

    show(again)

    expect(toastTexts()).toEqual(['Saved', 'Another one', 'Server refused'])
    // The one that fades out loses its role at once.
    expect(screen.getAllByRole(role).filter((toast) => toast.textContent!.includes('Server refused'))).toHaveLength(1)
    await wait(MOVES)
    expect(screen.getAllByText('Server refused')).toHaveLength(1)
  })

  it('stays beside a toast of another kind, title or text, and a repeated success shows twice', () => {
    show(
      ['error', 'Server refused', { title: 'Save failed' }],
      ['error', 'Server refused', { title: 'Delete failed' }],
      ['warning', 'Server refused', { title: 'Save failed' }],
      ['error', 'Server is gone', { title: 'Save failed' }],
      ['success', 'Saved'],
      ['success', 'Saved'],
    )
    expect(openToasts()).toHaveLength(5 + 1)

    show(['error', 'Server refused', { title: 'Delete failed' }])

    expect(toastTexts()).toEqual(['Saved', 'Saved', 'Server refused', 'Server refused', 'Server is gone', 'Server refused'])
  })
})

describe('The pile at rest', () => {
  it('has the newest toast in front and shows three cards', () => {
    show(['success', 'S1'], ['success', 'S2'], ['success', 'S3'], ['success', 'S4'])

    expect(pileAtRest()).toEqual(['S4', 'S3', 'S2'])
  })

  it('keeps an error in sight: it is the second card behind newer successes', () => {
    show(['warning', 'W1'], ['error', 'E1'], ['error', 'E2'], ['success', 'S1'], ['success', 'S2'], ['success', 'S3'])

    expect(pileAtRest()).toEqual(['S3', 'E2', 'S2'])
  })

  it('shows the newest warning as the second card when no error waits', () => {
    show(['warning', 'W1'], ['warning', 'W2'], ['success', 'S1'], ['success', 'S2'], ['success', 'S3'])

    expect(pileAtRest()).toEqual(['S3', 'W2', 'S2'])
  })

  it('leaves the order alone when an error or warning is among the three', () => {
    show(['error', 'E1'], ['success', 'S1'], ['warning', 'W1'], ['success', 'S2'])

    expect(pileAtRest()).toEqual(['S2', 'W1', 'S1'])
  })

  it('shows no X and no line, and no card stands out of the pile', () => {
    show(['success', 'S1'], ['error', 'E1'])
    expect(openToasts()).toHaveLength(2)

    expect(closable()).toEqual([])
    expect(lineSeen()).toBe(false)
  })

  it('shows the X on a single toast', async () => {
    show(['success', 'S1'])
    await wait(MOVES)
    expect(closable()).toEqual(['S1'])

    show(['error', 'E1'])
    expect(closable()).toEqual([])
    await wait(LIFE + MOVES)

    expect(toastTexts()).toEqual(['E1'])
    expect(closable()).toEqual(['E1'])
  })

  it("shows the front card's action button, which takes a click there", async () => {
    const user = pointer()
    const onClick = vi.fn()
    show(['success', 'S1'], [
      'error',
      "Suite 'Nightly' is running",
      { title: 'Delete refused', action: { label: 'View execution', onClick } },
    ])
    expect(closable()).toEqual([])
    const action = screen.getByRole('button', { name: 'View execution' })
    expect(isSeen(action)).toBe(true)

    await user.click(action)

    expect(onClick).toHaveBeenCalledOnce()
  })
})

describe('The open stack', () => {
  it('opens under the pointer with every toast, the line between the groups, and an X on each once it stands still', async () => {
    const user = pointer()
    show(['error', 'E1'], ['success', 'S1'], ['success', 'S2'], ['success', 'S3'], ['warning', 'W1'])
    expect(closable()).toEqual([])

    await user.hover(frontToast())
    expect(closable()).toEqual([])
    await wait(MOVES)

    expect(openToasts().every(isSeen)).toBe(true)
    expect(closable()).toEqual(['S1', 'S2', 'S3', 'E1', 'W1'])
    expect(lineSeen()).toBe(true)

    await leavePile(user)
    await wait(MOVES)
    expect(closable()).toEqual([])
    expect(lineSeen()).toBe(false)
  })

  it.each([
    ['errors and warnings', 'S1', ['E1', 'W1']],
    ['infos and successes', 'E1', ['S1', 'I1']],
  ] as const)('loses its line once only %s are left', async (_group, closed, left) => {
    const user = pointer()
    show(['success', 'S1'], ['error', 'E1'])
    show(closed === 'S1' ? ['warning', 'W1'] : ['info', 'I1'])
    await openPile(user)
    expect(lineSeen()).toBe(true)

    await user.click(closeButton(toastWith(closed)))
    await wait(MOVES)

    expect(closable()).toEqual(left)
    expect(lineSeen()).toBe(false)
  })

  it('a new toast joins the open stack', async () => {
    const user = pointer()
    show(['success', 'S1'], ['error', 'E1'])
    await openPile(user)

    show(['error', 'E2'], ['success', 'S2'])
    await wait(MOVES)

    expect(closable()).toEqual(['S1', 'S2', 'E1', 'E2'])
  })

  it('a closed toast fades out with no role while it goes', async () => {
    const user = pointer()
    show(['error', 'E1'], ['error', 'E2'], ['success', 'S1'])
    await openPile(user)
    expect(closable()).toEqual(['S1', 'E1', 'E2'])

    await user.click(closeButton(toastWith('E1')))

    expect(toastTexts()).toEqual(['S1', 'E2'])
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    await wait(MOVES)
    expect(screen.queryByText('E1')).not.toBeInTheDocument()
  })
})

describe('The time left stands still', () => {
  it('while the stack is open, and goes on when it closes', async () => {
    const user = pointer()
    show(['success', 'S1'], ['success', 'S2'])
    await wait(3000)

    await openPile(user)
    for (const toast of openToasts()) expect(toast).toHaveAttribute('data-paused', 'true')
    await wait(60_000)
    expect(toastTexts()).toEqual(['S1', 'S2'])

    await leavePile(user)
    for (const toast of openToasts()) expect(toast).toHaveAttribute('data-paused', 'false')
    await wait(1800)
    expect(openToasts()).toHaveLength(2)
    await wait(200 + MOVES)
    expect(openToasts()).toHaveLength(0)
  })

  it('while the pointer is on a single toast', async () => {
    const user = pointer()
    show(['success', 'S1'])
    expect(timeBar(toastWith('S1'))).toBeInTheDocument()
    await wait(3000)

    await user.hover(toastWith('S1'))
    expect(toastWith('S1')).toHaveAttribute('data-paused', 'true')
    await wait(60_000)
    expect(toastTexts()).toEqual(['S1'])

    await leavePile(user)
    await wait(2000 + MOVES)
    expect(openToasts()).toHaveLength(0)
  })
})

describe('Roles and keyboard', () => {
  it('announces an error as an alert and every other toast as a status', () => {
    show(['error', 'E1'], ['warning', 'W1'], ['info', 'I1'], ['success', 'S1'])
    expect(timeBar(toastWith('I1'))).toBeInTheDocument()

    expect(screen.getAllByRole('alert').map((toast) => toast.textContent)).toEqual(['E1'])
    expect(screen.getAllByRole('status')).toHaveLength(3)
  })

  it('Tab reaches the first X, which opens the pile; Enter and Space close a toast and focus goes to the next X', async () => {
    const user = pointer()
    show(['error', 'E1'], ['success', 'S1'], ['warning', 'W1'])
    screen.getByRole('button', { name: 'Elsewhere' }).focus()
    expect(closable()).toEqual([])

    await user.tab()
    await wait(MOVES)
    expect(closeButton(toastWith('S1'))).toHaveFocus()
    expect(closable()).toEqual(['S1', 'E1', 'W1'])

    await user.keyboard('{Enter}')
    expect(toastTexts()).toEqual(['E1', 'W1'])
    expect(closeButton(toastWith('E1'))).toHaveFocus()
    await wait(MOVES)

    await user.keyboard(' ')
    expect(toastTexts()).toEqual(['W1'])
    expect(closeButton(toastWith('W1'))).toHaveFocus()
  })

  it('does not open for a focus the browser does not show, such as from a mouse press', async () => {
    show(['success', 'S1'], ['error', 'E1'])
    const button = closeButton(toastWith('S1'))
    const matches = button.matches.bind(button)
    vi.spyOn(button, 'matches').mockImplementation(
      (selector: string) => selector !== ':focus-visible' && matches(selector),
    )

    act(() => button.focus())

    expect(button).toHaveFocus()
    expect(closable()).toEqual([])
    await wait(LIFE + MOVES)
    expect(toastTexts()).toEqual(['E1'])
  })

  it('closes again when focus leaves, and the time goes on', async () => {
    const user = pointer()
    show(['success', 'S1'], ['error', 'E1'])
    screen.getByRole('button', { name: 'Elsewhere' }).focus()
    await user.tab()
    await wait(60_000)
    expect(toastTexts()).toEqual(['S1', 'E1'])
    expect(closable()).toEqual(['S1', 'E1'])

    act(() => screen.getByRole('button', { name: 'Elsewhere' }).focus())
    expect(closable()).toEqual([])
    await wait(LIFE + MOVES)

    expect(toastTexts()).toEqual(['E1'])
  })
})

describe('Reduced motion', () => {
  it('opens and closes the same, and the time bar still runs', async () => {
    vi.mocked(window.matchMedia).mockImplementation(
      (query) =>
        ({
          matches: query.includes('reduce'),
          media: query,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        }) as unknown as MediaQueryList,
    )
    const user = pointer()
    show(['success', 'S1'], ['error', 'E1'])
    expect(timeBar(toastWith('S1'))).toBeInTheDocument()

    await openPile(user)
    expect(closable()).toEqual(['S1', 'E1'])
    await leavePile(user)
    await wait(LIFE + MOVES)

    expect(toastTexts()).toEqual(['E1'])
  })
})
