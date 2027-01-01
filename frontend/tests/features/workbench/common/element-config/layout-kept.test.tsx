// The Block settings window: its sections and branch cards kept per Block for the browser session (REQ-5.2.1.50).

import '../../../../utils/tree-sitter-setup'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ElementConfigModal } from '@/features/workbench/common/element-config'
import { useLayoutSessionStore } from '@/stores/layout-session-store'

vi.mock('@/features/profiles/api/crud', () => ({
  fetchProfiles: vi.fn(async () => ({
    data: [],
    pagination: { total: 0, page: 1, per_page: 100, total_pages: 1 },
  })),
  fetchProfile: vi.fn(),
  fetchProfileTypeSchema: vi.fn(async () => ({ type: 'http', fields: [] })),
}))

vi.mock('@/services/tls-capabilities', () => ({
  fetchTlsCapabilities: vi.fn(async () => ({ ciphers: [] })),
}))

vi.mock('@/hooks/use-environments', () => ({
  useEnvironments: () => ({ environments: [], readLatest: async () => [], isLoading: false, error: null }),
}))

type ModalElement = React.ComponentProps<typeof ElementConfigModal>['element']

function block(id: string, elementType: string, currentValues: Record<string, unknown> = {}): ModalElement {
  return {
    id,
    name: id,
    elementType,
    nodeType: ['if-else', 'switch-case'].includes(elementType) ? 'control' : 'plugin',
    version: '1.0.0',
    availableVersions: ['1.0.0'],
    parameters: [],
    outputs: [],
    currentValues,
    outputBindings: {},
  } as ModalElement
}

const http = (id: string) => block(id, 'http-client', { url: 'https://api.example.com', method: 'GET' })

/** Opens the Block settings window of one Block, in this tab. */
async function openWindow(element: ModalElement) {
  await act(async () => {
    render(<ElementConfigModal isOpen onClose={vi.fn()} element={element} onSave={vi.fn()} />, {
      wrapper: MemoryRouter,
    })
  })
}

async function reopen(element: ModalElement) {
  cleanup()
  await openWindow(element)
}

const section = (name: string) => screen.getByTestId(`group-header-${name}`)

async function press(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element)
  })
}

afterEach(cleanup)

describe('Block settings sections kept', () => {
  it('a parameter section comes back open in the same Block, and stays closed in another one', async () => {
    await openWindow(http('http-1'))
    expect(section('Auth')).toHaveAttribute('aria-expanded', 'false')
    await press(section('Auth'))
    expect(section('Auth')).toHaveAttribute('aria-expanded', 'true')

    await reopen(http('http-1'))
    expect(section('Auth')).toHaveAttribute('aria-expanded', 'true')
    expect(section('Body')).toHaveAttribute('aria-expanded', 'false')

    await reopen(http('http-2'))
    expect(section('Auth')).toHaveAttribute('aria-expanded', 'false')
  })

  it('a section that starts open comes back closed once closed', async () => {
    await openWindow(block('ssh-1', 'ssh-session-open'))
    expect(section('Connection')).toHaveAttribute('aria-expanded', 'true')
    await press(section('Connection'))
    expect(section('Connection')).toHaveAttribute('aria-expanded', 'false')

    await reopen(block('ssh-1', 'ssh-session-open'))
    expect(section('Connection')).toHaveAttribute('aria-expanded', 'false')

    await reopen(block('ssh-2', 'ssh-session-open'))
    expect(section('Connection')).toHaveAttribute('aria-expanded', 'true')
  })

  it('Secrets comes back open in the same Block, and stays closed in another one', async () => {
    const secrets = () => screen.getByTestId('secrets-section-trigger')
    await openWindow(http('http-1'))
    expect(secrets()).toHaveAttribute('aria-expanded', 'false')
    await press(secrets())
    expect(secrets()).toHaveAttribute('aria-expanded', 'true')

    await reopen(http('http-1'))
    expect(secrets()).toHaveAttribute('aria-expanded', 'true')

    await reopen(http('http-2'))
    expect(secrets()).toHaveAttribute('aria-expanded', 'false')
  })

  it('Sorts and Filters of a CSV converter are each kept per Block', async () => {
    const sorts = () => screen.getByTestId('csv-sorts-section-trigger')
    const filters = () => screen.getByTestId('csv-filters-section-trigger')
    await openWindow(block('csv-1', 'csv-parser'))
    expect(sorts()).toHaveAttribute('aria-expanded', 'false')
    await press(sorts())
    expect(sorts()).toHaveAttribute('aria-expanded', 'true')

    await reopen(block('csv-1', 'csv-parser'))
    expect(sorts()).toHaveAttribute('aria-expanded', 'true')
    expect(filters()).toHaveAttribute('aria-expanded', 'false')

    await press(filters())
    await press(sorts())
    await reopen(block('csv-1', 'csv-parser'))
    expect(sorts()).toHaveAttribute('aria-expanded', 'false')
    expect(filters()).toHaveAttribute('aria-expanded', 'true')

    await reopen(block('csv-2', 'csv-parser'))
    expect(filters()).toHaveAttribute('aria-expanded', 'false')
  })

  it('a section comes back open after a page load in the same tab', async () => {
    await openWindow(http('http-1'))
    await press(section('Auth'))
    expect(section('Auth')).toHaveAttribute('aria-expanded', 'true')
    cleanup()
    const kept = sessionStorage.getItem('wave-layout-session')
    expect(kept).not.toBeNull()

    useLayoutSessionStore.setState({ values: {} })
    sessionStorage.setItem('wave-layout-session', kept!)
    await act(async () => {
      await useLayoutSessionStore.persist.rehydrate()
    })
    await openWindow(http('http-1'))

    expect(section('Auth')).toHaveAttribute('aria-expanded', 'true')
  })
})

const CONDITION = { id: 'a1', type: 'literal', variable: 'x', value_type: 'integer', operator: 'equals', reference_value: '1' }

const branchBlocks = [
  {
    kind: 'If / Else',
    element: (id: string) =>
      block(id, 'if-else', {
        branches: [
          { id: 'branch_0', type: 'if', label: '', conditions: [CONDITION] },
          { id: 'branch_1', type: 'else', label: '' },
        ],
      }),
    first: 'branch-card-branch_0',
    second: 'branch-card-branch_1',
  },
  {
    kind: 'Switch',
    element: (id: string) =>
      block(id, 'switch-case', {
        branches: [
          { id: 'branch_0', type: 'case', label: 'one', conditions: [CONDITION] },
          { id: 'branch_1', type: 'case', label: 'two', conditions: [CONDITION] },
        ],
      }),
    first: 'case-card-branch_0',
    second: 'case-card-branch_1',
  },
]

describe('Branch cards kept', () => {
  it.each(branchBlocks)(
    '$kind: a card comes back as left, for its own Block and branch only',
    async ({ element, first, second }) => {
      const toggle = (card: string) =>
        within(screen.getByTestId(card)).getByRole('button', { name: /^(Collapse|Expand) / })
      await openWindow(element('block-1'))
      const start = toggle(first).getAttribute('aria-expanded')!
      const other = start === 'true' ? 'false' : 'true'
      expect(toggle(second)).toHaveAttribute('aria-expanded', start)
      await press(toggle(first))
      expect(toggle(first)).toHaveAttribute('aria-expanded', other)

      await reopen(element('block-1'))
      expect(toggle(first)).toHaveAttribute('aria-expanded', other)
      expect(toggle(second)).toHaveAttribute('aria-expanded', start)

      await reopen(element('block-2'))
      expect(toggle(first)).toHaveAttribute('aria-expanded', start)
    },
  )
})
