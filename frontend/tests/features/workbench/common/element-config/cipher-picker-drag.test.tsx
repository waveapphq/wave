// The preference order a person changes by dragging a cipher.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import type { TlsCapabilities } from '@/services/tls-capabilities'

// jsdom has no pointer layout, so the drag context hands its handlers to the test.
const drag = vi.hoisted(() => ({ contexts: [] as import('@dnd-kit/core').DndContextProps[], dragging: '' }))
vi.mock('@dnd-kit/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dnd-kit/core')>()),
  DndContext: (props: import('@dnd-kit/core').DndContextProps) => {
    drag.contexts.push(props)
    return <>{props.children}</>
  },
  DragOverlay: ({ children }: { children?: React.ReactNode }) => <div data-testid="overlay">{children}</div>,
}))
vi.mock('@dnd-kit/sortable', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dnd-kit/sortable')>()),
  SortableContext: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useSortable: ({ id }: { id: string }) => ({
    setNodeRef: () => {},
    setActivatorNodeRef: () => {},
    attributes: {},
    listeners: {},
    transform: null,
    transition: undefined,
    isDragging: id === drag.dragging,
  }),
}))

vi.mock('@/services/tls-capabilities', () => ({ fetchTlsCapabilities: vi.fn() }))

import { CipherPickerSheet } from '@/features/workbench/common/element-config/cipher-picker/cipher-picker-sheet'
import { fetchTlsCapabilities } from '@/services/tls-capabilities'

const CAPABILITIES = {
  defaults: {},
  ciphers: [
    { openssl: 'ECDHE-RSA-AES128-GCM-SHA256', iana: 'TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256', min_version: '1.2', max_version: '1.2' },
    { openssl: 'ECDHE-RSA-AES256-GCM-SHA384', iana: 'TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384', min_version: '1.2', max_version: '1.2' },
    { openssl: 'TLS_AES_128_GCM_SHA256', iana: 'TLS_AES_128_GCM_SHA256', min_version: '1.3', max_version: '1.3' },
  ],
} as unknown as TlsCapabilities

const FIRST = 'ECDHE-RSA-AES128-GCM-SHA256'
const SECOND = 'ECDHE-RSA-AES256-GCM-SHA384'

async function renderPicker(value?: string[]) {
  const onSave = vi.fn()
  render(
    <CipherPickerSheet label="Cipher Suites" value={value} minVersion="1.0" maxVersion="1.3" onSave={onSave} onClose={vi.fn()} />,
  )
  await screen.findByTestId('cipher-table-tls12')
  return onSave
}

const order = () =>
  within(screen.getByTestId('cipher-table-tls12'))
    .getAllByTestId(/^cipher-row-/)
    .map((row) => row.dataset.testid!.replace('cipher-row-', ''))

/** The context of the TLS 1.0-1.2 table, the first of the two in the last render. */
const context = () => drag.contexts.at(-2)!
const drop = (id: string, over: string | null) =>
  act(() => context().onDragEnd!({ active: { id }, over: over === null ? null : { id: over } } as never))

beforeEach(() => {
  drag.contexts = []
  drag.dragging = ''
  vi.mocked(fetchTlsCapabilities).mockResolvedValue(CAPABILITIES)
})

describe('CipherPickerSheet - a drag', () => {
  it('moves the cipher to the place it is dropped on', async () => {
    await renderPicker([FIRST, SECOND])
    expect(order().slice(0, 2)).toEqual([FIRST, SECOND])

    drop(SECOND, FIRST)

    expect(order().slice(0, 2)).toEqual([SECOND, FIRST])
  })

  it('makes the default list explicit on the first move', async () => {
    await renderPicker()
    expect(order()).toEqual([FIRST, SECOND])

    drop(SECOND, FIRST)

    expect(order()).toEqual([SECOND, FIRST])
    expect(screen.getByTestId('cipher-picker-metric')).toHaveTextContent('3 selected')
  })

  it('keeps the order of a cipher dropped outside the list', async () => {
    await renderPicker([FIRST, SECOND])

    drop(SECOND, null)

    expect(order().slice(0, 2)).toEqual([FIRST, SECOND])
  })

  it('lifts only the cipher that is dragged', async () => {
    drag.dragging = FIRST
    await renderPicker([FIRST, SECOND])

    expect(screen.getByTestId(`cipher-row-${FIRST}`)).toHaveClass('opacity-80')
    expect(screen.getByTestId(`cipher-row-${SECOND}`)).not.toHaveClass('opacity-80')
  })
})
