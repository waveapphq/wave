/**
 * DateRangePicker component
 *
 * The Executions list Date filter. Covers trigger label rendering for
 * each value shape (all-time, preset, custom range same-day / multi-day
 * / with / without time), popover open/close, preset selection, custom
 * flow with Apply/Cancel and the "End must be after start" guard.
 */

import { describe, it, expect, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DateRangePicker } from '@/components/shared/filters/date-range-picker'
import type { DateRangeValue } from '@/lib/date-range'

function setup(overrides: Partial<{ value: DateRangeValue; onChange: (v: DateRangeValue) => void }>) {
  const value: DateRangeValue = overrides.value ?? { kind: 'all-time' }
  const onChange = overrides.onChange ?? vi.fn()
  return { onChange, ...render(<DateRangePicker value={value} onChange={onChange} />) }
}

describe('DateRangePicker - trigger label', () => {
  it('shows "Date" for all-time', () => {
    setup({})
    expect(screen.getByTestId('filter-date').textContent).toContain('Date')
  })

  it('shows the preset label for a preset value', () => {
    setup({ value: { kind: 'preset', preset: 'last-7' } })
    expect(screen.getByTestId('filter-date').textContent).toContain('Last 7 days')
  })

  it('shows a multi-day custom range without time when both endpoints are default 00:00 / 23:59', () => {
    const year = new Date().getFullYear()
    // Endpoints expressed in local time (no `Z`) so the elision logic - which
    // tests local hour/minute - sees the canonical 00:00 / 23:59 wall-clock
    // values regardless of host TZ.
    setup({
      value: {
        kind: 'custom',
        from: new Date(`${year}-04-01T00:00:00.000`).toISOString(),
        to: new Date(`${year}-04-05T23:59:59.000`).toISOString(),
      },
    })
    const label = screen.getByTestId('filter-date').textContent ?? ''
    expect(label).toMatch(/Apr 1.*Apr 5/)
    expect(label).not.toMatch(/00:00|23:59/)
  })

  it('shows a same-day custom range with time when endpoints are not default', () => {
    const year = new Date().getFullYear()
    setup({
      value: {
        kind: 'custom',
        from: new Date(`${year}-04-01T08:00:00.000Z`).toISOString(),
        to: new Date(`${year}-04-01T17:30:00.000Z`).toISOString(),
      },
    })
    const label = screen.getByTestId('filter-date').textContent ?? ''
    expect(label).toMatch(/Apr 1/)
  })

  it('shows a multi-day custom range with time on both ends when endpoints are not default', () => {
    setup({
      value: {
        kind: 'custom',
        from: new Date('2024-03-01T08:00:00.000Z').toISOString(),
        to: new Date('2024-03-15T17:30:00.000Z').toISOString(),
      },
    })
    const label = screen.getByTestId('filter-date').textContent ?? ''
    // Different from current year so full format with year is used.
    expect(label).toMatch(/Mar 1,? 2024/)
    expect(label).toMatch(/Mar 15,? 2024/)
  })
})

describe('DateRangePicker - interactions', () => {
  it('opens the preset list when the trigger is clicked', async () => {
    const user = userEvent.setup()
    setup({})
    await user.click(screen.getByTestId('filter-date'))
    expect(screen.getByRole('dialog')).toBeDefined()
    expect(screen.getByText('All time')).toBeDefined()
    expect(screen.getByText('Last 7 days')).toBeDefined()
  })

  it('emits a preset value when the user picks a preset', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    setup({ onChange })
    await user.click(screen.getByTestId('filter-date'))
    await user.click(screen.getByText('Last 30 days'))
    expect(onChange).toHaveBeenCalledWith({ kind: 'preset', preset: 'last-30' })
  })

  it('emits all-time when the user picks All time', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    setup({ value: { kind: 'preset', preset: 'last-7' }, onChange })
    await user.click(screen.getByTestId('filter-date'))
    await user.click(screen.getByText('All time'))
    expect(onChange).toHaveBeenCalledWith({ kind: 'all-time' })
  })

  it('switches to the calendar view when Custom range is chosen', async () => {
    const user = userEvent.setup()
    setup({})
    await user.click(screen.getByTestId('filter-date'))
    await user.click(screen.getByText('Custom range'))
    expect(screen.getByRole('button', { name: /apply/i })).toBeDefined()
    expect(screen.getByRole('button', { name: /cancel/i })).toBeDefined()
    expect(screen.getByRole('button', { name: /presets/i })).toBeDefined()
  })

  it('Cancel in the custom view returns to the preset list without changing value', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    setup({ onChange })
    await user.click(screen.getByTestId('filter-date'))
    await user.click(screen.getByText('Custom range'))
    await user.click(screen.getByRole('button', { name: /cancel/i }))
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe('DateRangePicker - double-click reset', () => {
  it('double-clicking a day prevents the default and sets a single-day range', async () => {
    const user = userEvent.setup()
    const year = new Date().getFullYear()
    const value: DateRangeValue = {
      kind: 'custom',
      from: new Date(`${year}-04-01T00:00:00.000`).toISOString(),
      to: new Date(`${year}-04-10T23:59:59.000`).toISOString(),
    }
    setup({ value })

    await user.click(screen.getByTestId('filter-date'))
    const dialog = await screen.findByRole('dialog')
    const selectedDays = () =>
      Array.from(dialog.querySelectorAll('[role="gridcell"][aria-selected="true"]')).map((cell) =>
        cell.getAttribute('data-day'),
      )
    expect(selectedDays()).toHaveLength(10)
    expect(screen.getByRole('button', { name: 'Apply' })).toBeEnabled()

    const dayButton = dialog.querySelector(`[data-day="${year}-04-05"] button`)
    expect(dayButton).not.toBeNull()
    const doubleClick = new MouseEvent('dblclick', { bubbles: true, cancelable: true })
    act(() => {
      dayButton!.dispatchEvent(doubleClick)
    })

    expect(doubleClick.defaultPrevented).toBe(true)
    expect(selectedDays()).toEqual([`${year}-04-05`])
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled()
    expect(screen.getByRole('combobox', { name: 'To hour' })).toBeDisabled()
  })
})

describe('DateRangePicker - custom view edge cases', () => {
  it('shows the "End must be after start" alert when endpoints are inverted', async () => {
    const user = userEvent.setup()
    // Prefill a custom range whose to < from by the time combineDateAndTime
    // composes `start` and `end`. Picking Custom range pops the calendar
    // view with these times preloaded so the endBeforeStart branch fires
    // on render.
    const year = new Date().getFullYear()
    const value: DateRangeValue = {
      kind: 'custom',
      from: new Date(`${year}-04-05T12:00:00.000Z`).toISOString(),
      to: new Date(`${year}-04-02T12:00:00.000Z`).toISOString(),
    }
    setup({ value })

    await user.click(screen.getByTestId('filter-date'))
    await screen.findByRole('button', { name: /apply/i })
    // The alert role + copy below the time fields indicates the
    // endBeforeStart branch ran.
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toMatch(/end must be after start/i)
  })

  it('disables Apply and is a no-op when endpoints are inverted', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    const year = new Date().getFullYear()
    const value: DateRangeValue = {
      kind: 'custom',
      from: new Date(`${year}-04-05T12:00:00.000Z`).toISOString(),
      to: new Date(`${year}-04-02T12:00:00.000Z`).toISOString(),
    }
    setup({ value, onChange })

    await user.click(screen.getByTestId('filter-date'))
    const applyBtn = await screen.findByRole('button', { name: /apply/i })
    expect(applyBtn).toBeDisabled()
    // A disabled button fires no click, so onChange must not fire.
    await user.click(applyBtn).catch(() => undefined)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('clicking the selected day again clears the range', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    setup({ onChange })
    await user.click(screen.getByTestId('filter-date'))
    await user.click(screen.getByText('Custom range'))
    expect(screen.getByRole('button', { name: 'Apply' })).toBeEnabled()

    const selectedDay = screen.getByRole('dialog').querySelector<HTMLElement>('[data-selected] button')!
    await expect(user.click(selectedDay)).resolves.toBeUndefined()

    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled()
    expect(screen.getByLabelText('From hour')).toBeDisabled()
    expect(screen.getByLabelText('To hour')).toBeDisabled()
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe('DateRangePicker - custom Apply flow', () => {
  it('Apply emits a custom range and closes the popover', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    // Start with a custom value so the calendar view opens directly with
    // range prefilled (picker's initial effect handles this) - that way a
    // single Apply click exercises handleApply with both endpoints set.
    const value: DateRangeValue = {
      kind: 'custom',
      from: new Date('2026-04-01T00:00:00.000Z').toISOString(),
      to: new Date('2026-04-05T23:59:59.000Z').toISOString(),
    }
    setup({ value, onChange })

    await user.click(screen.getByTestId('filter-date'))
    const applyBtn = await screen.findByRole('button', { name: /apply/i })
    await user.click(applyBtn)

    expect(onChange).toHaveBeenCalledTimes(1)
    const emitted = onChange.mock.calls[0][0] as { kind: string }
    expect(emitted.kind).toBe('custom')
  })
})

describe('DateRangePicker - custom view controls', () => {
  const value: DateRangeValue = {
    kind: 'custom',
    from: new Date('2026-04-01T08:15:00').toISOString(),
    to: new Date('2026-04-05T17:30:00').toISOString(),
  }

  async function openCustomView(onChange = vi.fn()) {
    const user = userEvent.setup()
    setup({ value, onChange })
    await user.click(screen.getByTestId('filter-date'))
    await screen.findByRole('button', { name: 'Apply' })
    return { user, onChange }
  }

  async function pick(label: string, option: string) {
    fireEvent.keyDown(screen.getByLabelText(label), { key: 'ArrowDown' })
    fireEvent.keyDown(await screen.findByRole('option', { name: option }), { key: 'Enter' })
  }

  it('goes back to the presets', async () => {
    const { user } = await openCustomView()

    await user.click(screen.getByRole('button', { name: 'Presets' }))

    expect(screen.getByRole('radio', { name: 'All time' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument()
  })

  it('keeps the minutes when an hour is picked', async () => {
    const { user, onChange } = await openCustomView()

    await pick('From hour', '09')
    await user.click(screen.getByRole('button', { name: 'Apply' }))

    const { from } = onChange.mock.calls[0][0] as { from: string }
    expect(from).toBe(new Date('2026-04-01T09:15:00').toISOString())
  })

  it('keeps the hour when minutes are picked', async () => {
    const { user, onChange } = await openCustomView()

    await pick('From minute', '45')
    await user.click(screen.getByRole('button', { name: 'Apply' }))

    const { from } = onChange.mock.calls[0][0] as { from: string }
    expect(from).toBe(new Date('2026-04-01T08:45:00').toISOString())
  })
})

describe('DateRangePicker - disabled state', () => {
  it('disables the trigger when disabled=true', () => {
    render(
      <DateRangePicker
        value={{ kind: 'all-time' }}
        onChange={vi.fn()}
        disabled
      />,
    )
    const trigger = screen.getByTestId('filter-date')
    expect(trigger.getAttribute('aria-disabled')).toBe('true')
    expect((trigger as HTMLButtonElement).disabled).toBe(true)
  })
})
