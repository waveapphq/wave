/** REQ-3.2.1.2, RUN-10: the Runtime Options menu. */

import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { RuntimeOptionsPopover } from '@/features/workbench/common/canvas/canvas-action-bar/runtime-options-popover'

const DEFAULTS = {
  logLevel: 'INFO' as const,
  resetStateOnRun: false,
  pauseOnErrors: false,
  pauseOnFirstBlock: false,
}
type Options = Omit<typeof DEFAULTS, 'logLevel'> & { logLevel: 'DEBUG' | 'INFO' | 'ERROR' }

function Path() {
  return <output data-testid="path">{useLocation().pathname}</output>
}

function show(options: Partial<Options> = {}, defaults: Options = DEFAULTS) {
  const calls = { onOptionsChange: vi.fn(), onRestoreDefaults: vi.fn() }
  render(
    <MemoryRouter initialEntries={['/workbench']}>
      <RuntimeOptionsPopover options={{ ...defaults, ...options }} defaults={defaults} {...calls} />
      <Path />
    </MemoryRouter>,
  )
  return calls
}
const button = () => screen.getByRole('button', { name: 'Runtime Options' })
async function openMenu() {
  await userEvent.click(button())
  return within(screen.getByRole('dialog', { name: 'Runtime Options' }))
}

describe('RuntimeOptionsPopover', () => {
  it('lists the options in order, Pause on First Block under Debug', async () => {
    show()
    const menu = await openMenu()
    expect(menu.getByRole('combobox', { name: 'Log Level' })).toHaveTextContent('INFO')
    const names = menu.getAllByRole('checkbox').map((box) => box.closest('label')?.textContent)
    expect(names).toEqual(['Reset State on Run', 'Pause on Errors', 'Pause on First Block'])
    const heading = menu.getByText('Debug')
    const first = menu.getByRole('checkbox', { name: 'Pause on First Block' })
    const errors = menu.getByRole('checkbox', { name: 'Pause on Errors' })
    expect(heading.compareDocumentPosition(first)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(heading.compareDocumentPosition(errors)).toBe(Node.DOCUMENT_POSITION_PRECEDING)
    expect(menu.getByRole('button', { name: 'Manage Defaults' })).toBeInTheDocument()
  })

  it.each([
    ['Reset State on Run', 'resetStateOnRun'],
    ['Pause on Errors', 'pauseOnErrors'],
    ['Pause on First Block', 'pauseOnFirstBlock'],
  ])('changes only %s', async (name, key) => {
    const { onOptionsChange } = show()
    const menu = await openMenu()
    await userEvent.click(menu.getByRole('checkbox', { name }))
    expect(onOptionsChange.mock.calls).toEqual([[{ [key]: true }]])
  })

  it('offers the five levels', async () => {
    const { onOptionsChange } = show()
    const menu = await openMenu()
    await userEvent.click(menu.getByRole('combobox', { name: 'Log Level' }))
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'DEBUG',
      'INFO',
      'WARN',
      'ERROR',
      'FATAL',
    ])
    await userEvent.click(screen.getByRole('option', { name: 'DEBUG' }))
    expect(onOptionsChange).toHaveBeenCalledWith({ logLevel: 'DEBUG' })
  })

  it.each<[string, Partial<Options>, boolean]>([
    ['nothing changed', {}, false],
    ['an option is on', { pauseOnErrors: true }, true],
    ['Log Level was raised', { logLevel: 'ERROR' }, true],
    ['Log Level was lowered', { logLevel: 'DEBUG' }, true],
  ])('is blue only when an option counts: %s', (_state, options, blue) => {
    show(options)
    expect(button().classList.contains('text-primary')).toBe(blue)
  })

  it('is blue for an option that is on by default, with nothing to restore', async () => {
    show({}, { ...DEFAULTS, resetStateOnRun: true })
    expect(button()).toHaveClass('text-primary')
    const menu = await openMenu()
    expect(menu.queryByRole('button', { name: 'Restore Defaults' })).not.toBeInTheDocument()
  })

  it('restores the defaults, as its last control', async () => {
    const { onRestoreDefaults } = show({ logLevel: 'DEBUG' })
    const menu = await openMenu()
    const restore = menu.getByRole('button', { name: 'Restore Defaults' })
    expect(menu.getAllByRole('button').at(-1)).toBe(restore)
    await userEvent.click(restore)
    expect(onRestoreDefaults).toHaveBeenCalledTimes(1)
  })

  it('closes and opens the Workbench settings page by Manage Defaults', async () => {
    show()
    const menu = await openMenu()
    await userEvent.click(menu.getByRole('button', { name: 'Manage Defaults' }))
    expect(screen.getByTestId('path')).toHaveTextContent('/settings/general/workbench')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Runtime Options' })).not.toBeInTheDocument())
  })
})
