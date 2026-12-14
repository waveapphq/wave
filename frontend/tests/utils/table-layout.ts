// The layout choices of a table: its page size and its columns.

import { fireEvent, screen, waitFor } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'

export const rowsShown = () => screen.getByRole('table').querySelectorAll('tbody > tr').length

export const pageSizePicker = () => screen.getByTestId('page-size-selector')

export async function pickPageSize(size: number) {
  fireEvent.keyDown(pageSizePicker(), { key: 'ArrowDown' })
  fireEvent.keyDown(await screen.findByRole('option', { name: String(size) }), { key: 'Enter' })
  await waitFor(() => {
    if (pageSizePicker().textContent !== String(size)) throw new Error(`The page size is not ${size} yet`)
  })
}

/** Switches one column in the Columns menu, then closes the menu. */
export async function toggleColumn(user: UserEvent, label: string) {
  await user.click(screen.getByTestId('columns-button'))
  await user.click(await screen.findByRole('menuitemcheckbox', { name: label }))
  await user.keyboard('{Escape}')
}

export const columnShown = (label: string) =>
  screen.queryByRole('columnheader', { name: new RegExp(`^${label}`) }) !== null
