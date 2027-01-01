// The one Environment list of every Environment window (REQ-5.2.1.28).

import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

vi.mock('@/lib/api', async () => (await import('../../utils/fake-api')).fakeApiModule)

import { answerApi } from '../../utils/fake-api'
import { RunDialog } from '@/components/shared/dialogs/run-dialog'
import {
  environmentRow,
  environmentSearch,
  environmentWindow,
  filledRows,
  queryEnvironmentWindow,
  shownLines,
} from '../../utils/environment-window'

const NAMES = ['Production', 'Staging', 'Development', 'QA', 'Load Test', 'DR Site', 'Integration']
const ENVIRONMENTS = NAMES.map((name) => ({ id: `env-${name.toLowerCase().replace(' ', '-')}`, name }))
const named = (name: string) => ENVIRONMENTS.find((env) => env.name === name)!
/** Newest run first. */
const RECENT = ['Staging', 'Development', 'QA'].map(named)
const MANAGE = 'Manage Environments'

const onRun = vi.fn()
const onSelect = vi.fn()

/** A page with a Run button that opens the window, which keeps the choice between its openings. */
function Page({
  chosen = null,
  recent = RECENT,
  environments = ENVIRONMENTS,
}: {
  chosen?: string | null
  recent?: typeof ENVIRONMENTS
  environments?: typeof ENVIRONMENTS
}) {
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState(chosen === null ? null : named(chosen).id)
  return (
    <MemoryRouter>
      <button type="button" onClick={() => setOpen(true)}>
        Open window
      </button>
      <RunDialog
        open={open}
        onOpenChange={setOpen}
        onOpened={vi.fn()}
        entityType="test"
        entityName="Checkout flow"
        entityId="test-1"
        environments={environments}
        recentEnvironments={recent}
        selectedEnvironmentId={selected}
        onEnvironmentSelect={(id) => {
          onSelect(id)
          setSelected(id)
        }}
        onRun={onRun}
        onCancel={() => setOpen(false)}
      />
    </MemoryRouter>
  )
}

async function openWindow(user: ReturnType<typeof userEvent.setup>, props: React.ComponentProps<typeof Page> = {}) {
  render(<Page {...props} />)
  await user.click(screen.getByRole('button', { name: 'Open window' }))
  expect(environmentWindow()).toBeInTheDocument()
}

const lines = () => shownLines(NAMES)

beforeEach(() => {
  answerApi('GET /executions/in-progress', () => new Promise(() => {}))
  vi.mocked(Element.prototype.scrollIntoView).mockClear()
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('Environment list - order', () => {
  it('a recent choice: on top, then the other recent ones by newest run, then Others from A to Z', async () => {
    await openWindow(userEvent.setup(), { chosen: 'Development' })

    expect(lines()).toEqual([
      'Development',
      'Recent',
      'Staging',
      'QA',
      'Others',
      'DR Site',
      'Integration',
      'Load Test',
      'Production',
      MANAGE,
    ])
    expect(filledRows()).toEqual(['Development'])
  })

  it('a choice that is not recent: on top, then every recent one, then Others without it', async () => {
    await openWindow(userEvent.setup(), { chosen: 'Load Test' })

    expect(lines()).toEqual([
      'Load Test',
      'Recent',
      'Staging',
      'Development',
      'QA',
      'Others',
      'DR Site',
      'Integration',
      'Production',
      MANAGE,
    ])
    expect(filledRows()).toEqual(['Load Test'])
  })

  it('no choice: no top row and no filled one', async () => {
    await openWindow(userEvent.setup())

    expect(lines()).toEqual([
      'Recent',
      'Staging',
      'Development',
      'QA',
      'Others',
      'DR Site',
      'Integration',
      'Load Test',
      'Production',
      MANAGE,
    ])
    expect(filledRows()).toEqual([])
  })

  it.each([
    ['nothing chosen', null, ['Development', 'DR Site', 'Integration', 'Load Test', 'Production', 'QA', 'Staging']],
    ['QA chosen', 'QA', ['QA', 'Development', 'DR Site', 'Integration', 'Load Test', 'Production', 'Staging']],
  ])('no recent one, %s: no labels at all', async (_state, chosen, expected) => {
    await openWindow(userEvent.setup(), { chosen, recent: [] })

    expect(lines()).toEqual([...expected, MANAGE])
  })

  it('nothing left for Others: no Others label', async () => {
    await openWindow(userEvent.setup(), { chosen: 'QA', environments: RECENT })

    expect(lines()).toEqual(['QA', 'Recent', 'Staging', 'Development', MANAGE])
  })
})

describe('Environment list - picking', () => {
  it('a click moves only the fill; the rows stay, and the next opening has the choice on top', async () => {
    const user = userEvent.setup()
    await openWindow(user, { chosen: 'Development' })
    const before = lines()
    expect(filledRows()).toEqual(['Development'])

    await user.click(environmentRow('Production'))

    expect(onSelect).toHaveBeenCalledExactlyOnceWith('env-production')
    expect(filledRows()).toEqual(['Production'])
    expect(within(environmentRow('Production')).getByTestId('checkmark-icon')).toBeInTheDocument()
    expect(lines()).toEqual(before)
    expect(before[0]).toBe('Development')
    expect(before.filter((line) => line === 'Production')).toHaveLength(1)

    await user.click(within(environmentWindow()).getByRole('button', { name: 'Cancel' }))
    await user.click(screen.getByRole('button', { name: 'Open window' }))
    expect(lines().slice(0, 2)).toEqual(['Production', 'Recent'])
    expect(lines().filter((line) => line === 'Production')).toHaveLength(1)
  })
})

describe('Environment list - search', () => {
  it('shows the matches as one list from A to Z with no labels', async () => {
    const user = userEvent.setup()
    await openWindow(user, { chosen: 'Staging' })

    await user.type(environmentSearch(), 'st')

    expect(lines()).toEqual(['Load Test', 'Staging', MANAGE])
    expect(filledRows()).toEqual(['Staging'])
  })

  it('says when nothing matches', async () => {
    const user = userEvent.setup()
    await openWindow(user)

    await user.type(environmentSearch(), 'zzz')

    expect(lines()).toEqual(['No environments found', MANAGE])
  })

  it('cleared, brings the list back as it was with the filled row in view', async () => {
    const user = userEvent.setup()
    await openWindow(user, { chosen: 'Development' })
    const before = lines()
    await user.click(environmentRow('Production'))
    await user.type(environmentSearch(), 'qa')
    expect(lines()).not.toEqual(before)
    vi.mocked(Element.prototype.scrollIntoView).mockClear()

    await user.click(within(environmentWindow()).getByRole('button', { name: 'Clear search' }))

    expect(environmentSearch()).toHaveValue('')
    expect(environmentSearch()).toHaveFocus()
    expect(lines()).toEqual(before)
    expect(filledRows()).toEqual(['Production'])
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toContain(environmentRow('Production'))
  })

  it('Enter picks when exactly one row is there, and never with more or none', async () => {
    const user = userEvent.setup()
    await openWindow(user)
    expect(lines()).toContain('Load Test')

    await user.type(environmentSearch(), 'st{Enter}')
    expect(onSelect).not.toHaveBeenCalled()

    await user.type(environmentSearch(), 'ag{Enter}')
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('env-staging')
    expect(filledRows()).toEqual(['Staging'])

    await user.type(environmentSearch(), 'zzz{Enter}')
    expect(onSelect).toHaveBeenCalledOnce()
    expect(onRun).not.toHaveBeenCalled()
  })

  it('Escape empties the box first, and closes the window once it is empty', async () => {
    const user = userEvent.setup()
    await openWindow(user)
    await user.type(environmentSearch(), 'qa')
    expect(environmentSearch()).toHaveValue('qa')

    await user.keyboard('{Escape}')
    expect(queryEnvironmentWindow()).toBeInTheDocument()
    expect(environmentSearch()).toHaveValue('')

    await user.keyboard('{Escape}')
    expect(queryEnvironmentWindow()).not.toBeInTheDocument()
    expect(onSelect).not.toHaveBeenCalled()
  })
})

describe('Environment list - keyboard', () => {
  it('arrows go from the box over every row to Manage Environments, and back into the box', async () => {
    const user = userEvent.setup()
    await openWindow(user, { chosen: 'Development' })
    const order = lines().filter((line) => line !== 'Recent' && line !== 'Others')
    expect(order).toHaveLength(NAMES.length + 1)
    environmentSearch().focus()

    await user.keyboard('{ArrowUp}')
    expect(environmentSearch()).toHaveFocus()
    for (const name of [...order, MANAGE]) {
      await user.keyboard('{ArrowDown}')
      expect(environmentRow(name)).toHaveFocus()
    }
    for (const name of order.slice(0, -1).reverse()) {
      await user.keyboard('{ArrowUp}')
      expect(environmentRow(name)).toHaveFocus()
    }
    await user.keyboard('{ArrowUp}')
    expect(environmentSearch()).toHaveFocus()
  })

  it.each(['{Enter}', ' '])('%j on a row picks it', async (key) => {
    const user = userEvent.setup()
    await openWindow(user, { chosen: 'Development' })
    environmentSearch().focus()
    await user.keyboard('{ArrowDown}')
    expect(environmentRow('Development')).toHaveFocus()
    await user.keyboard('{ArrowDown}')

    await user.keyboard(key)

    expect(onSelect).toHaveBeenCalledExactlyOnceWith('env-staging')
    expect(filledRows()).toEqual(['Staging'])
  })
})

describe('Environment list - Manage Environments', () => {
  it('stands below the scrolling list, also when nothing matches', async () => {
    const user = userEvent.setup()
    await openWindow(user)
    const list = screen.getByTestId('environments-scroll-area')
    const manage = environmentRow(MANAGE)
    expect(list).toContainElement(environmentRow('Production'))

    expect(list).not.toContainElement(manage)
    expect(list.compareDocumentPosition(manage) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    await user.type(environmentSearch(), 'zzz')
    expect(environmentRow(MANAGE)).toBeInTheDocument()
  })
})

describe('Environment window - focus', () => {
  const waysToClose = {
    Cancel: (user: ReturnType<typeof userEvent.setup>) =>
      user.click(within(environmentWindow()).getByRole('button', { name: 'Cancel' })),
    'the X': (user: ReturnType<typeof userEvent.setup>) =>
      user.click(within(environmentWindow()).getByRole('button', { name: 'Close' })),
    Escape: (user: ReturnType<typeof userEvent.setup>) => user.keyboard('{Escape}'),
  }

  it.each(Object.entries(waysToClose))(
    'starts in the search box, and goes back to the opener on %s',
    async (_way, close) => {
      const user = userEvent.setup()
      await openWindow(user, { chosen: 'Development' })
      expect(environmentSearch()).toHaveFocus()

      await close(user)

      expect(queryEnvironmentWindow()).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Open window' })).toHaveFocus()
      expect(onSelect).not.toHaveBeenCalled()
    },
  )
})
