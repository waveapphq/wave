/** REQ-3.4.2.7: the Text Size stepper, 10 to 18. */

import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { TextSizeStepper } from '@/components/shared/text-size-stepper'

const smaller = () => screen.getByRole('button', { name: 'Decrease text size' })
const larger = () => screen.getByRole('button', { name: 'Increase text size' })

describe('TextSizeStepper', () => {
  it('shows the size and steps it by one', async () => {
    const onChange = vi.fn()
    render(<TextSizeStepper value={12} onChange={onChange} />)
    expect(screen.getByText('12')).toBeInTheDocument()
    await userEvent.click(larger())
    await userEvent.click(smaller())
    expect(onChange.mock.calls).toEqual([[13], [11]])
  })

  it('stops at 10 and at 18', () => {
    const { rerender } = render(<TextSizeStepper value={10} onChange={vi.fn()} />)
    expect(smaller()).toBeDisabled()
    expect(larger()).toBeEnabled()
    rerender(<TextSizeStepper value={18} onChange={vi.fn()} />)
    expect(larger()).toBeDisabled()
    expect(smaller()).toBeEnabled()
  })

  it('takes no step while its page saves', () => {
    render(<TextSizeStepper value={12} onChange={vi.fn()} disabled />)
    expect(smaller()).toBeDisabled()
    expect(larger()).toBeDisabled()
  })
})
