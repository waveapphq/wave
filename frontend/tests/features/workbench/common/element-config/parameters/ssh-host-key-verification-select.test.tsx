/** SSH Session Open Host Key Verification choice on the sheet: labels shown, raw values stored (REQ-3.4.1.3, REQ-4.5.14). */

import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { EnumInput } from '@/features/workbench/common/element-config/parameters/parameter-value-inputs'
import type { Parameter } from '@/features/workbench/common/element-config/parameters/parameter-table-types'
import { getInputParams } from '@/features/workbench/lib/node-parameters'

function hostKeyRow(): Parameter {
  const row = (getInputParams('ssh-session-open') ?? []).find((p) => p.name === 'host_key_verification')
  expect(row, 'host_key_verification row').toBeDefined()
  return row as unknown as Parameter
}

function renderHostKey(effectiveValue: unknown, onChange = vi.fn()) {
  render(
    <EnumInput parameter={hostKeyRow()} effectiveValue={effectiveValue} onChange={onChange} showRequiredError={false} />,
  )
  return onChange
}

describe('SSH Session Open Host Key Verification choice', () => {
  it.each([
    ['strict', 'Strict'],
    ['accept-new', 'Accept New'],
    ['disabled', 'Disabled'],
  ])('shows the stored %s as %s on the closed choice', (stored, label) => {
    renderHostKey(stored)
    const trigger = screen.getByRole('combobox', { name: 'Host Key Verification' })

    expect(trigger).toBeInTheDocument()
    expect(trigger).toHaveTextContent(label)
    expect(trigger).not.toHaveTextContent(stored)
  })

  it('offers Strict, Accept New and Disabled in that order when open', async () => {
    const user = userEvent.setup()
    renderHostKey('disabled')
    await user.click(screen.getByRole('combobox', { name: 'Host Key Verification' }))
    const options = within(screen.getByRole('listbox')).getAllByRole('option')

    expect(options).toHaveLength(3)
    expect(options.map((option) => option.textContent ?? '')).toEqual(['Strict', 'Accept New', 'Disabled'])
  })

  it.each([
    ['Strict', 'strict', 'disabled'],
    ['Accept New', 'accept-new', 'disabled'],
    ['Disabled', 'disabled', 'strict'],
  ])('stores the raw value when %s is picked', async (label, stored, startingValue) => {
    const user = userEvent.setup()
    const onChange = renderHostKey(startingValue)
    await user.click(screen.getByRole('combobox', { name: 'Host Key Verification' }))

    await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: label }))
    expect(onChange).toHaveBeenCalledWith(stored)
  })
})
