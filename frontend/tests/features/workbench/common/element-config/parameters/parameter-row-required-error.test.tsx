/** ParameterRow required message waits until the row is left (FIELDERR-1, FIELDERR-3, REQ-3.4.2.2). */

import '../../../../../utils/tree-sitter-setup'
import { useState } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

// The "Edit value" sheet is heavy (CodeMirror); these tests only need the row's
// validation surface, so stub it out (mirrors parameter-row-string-kind).
vi.mock('@/features/workbench/common/variables/variable-inspect-modal/value-editor-sheet', () => ({
  ValueEditorSheet: () => null,
}))

import { ParameterRow } from '@/features/workbench/common/element-config/parameters/parameter-row'

const requiredStringParam = {
  name: 'host',
  label: 'Host',
  type: 'string' as const,
  required: true,
}

const requiredIntegerParam = {
  name: 'count',
  label: 'Count',
  type: 'integer' as const,
  required: true,
}

const failPatternParam = {
  name: 'fail_pattern',
  label: 'Fail pattern',
  type: 'string' as const,
  required: false,
  requiredWhenAll: [
    { field: 'stop_on_pattern', values: ['true'] },
    { field: 'pass_pattern', values: [''] },
  ],
  requiredMessage: 'Set a pass pattern, a fail pattern or both',
}

const conditionalRowWithoutMessage = {
  name: 'username',
  label: 'Username',
  type: 'string' as const,
  required: false,
  requiredWhenAll: [{ field: 'auth_type', values: ['basic'] }],
}

const defaultRowProps = {
  mode: 'input' as const,
  onChange: vi.fn(),
  availableVariables: [] as { name: string; type: string }[],
  expressionFields: [] as string[],
  onExpressionFieldsChange: vi.fn(),
  templateFields: [] as string[],
  onTemplateFieldsChange: vi.fn(),
}

type RowProps = React.ComponentProps<typeof ParameterRow>

/** Wrap ParameterRow in a table (it renders <tr>). */
function renderRow(props: RowProps) {
  return render(
    <table>
      <tbody>
        <ParameterRow {...props} />
      </tbody>
    </table>,
  )
}

/** A required integer row that keeps what the author types, as the config sheet does. */
function StatefulCountRow({
  initialValue,
  onValidationChange,
}: Readonly<{
  initialValue: unknown
  onValidationChange: (name: string, error: string | null) => void
}>) {
  const [value, setValue] = useState<unknown>(initialValue)
  return (
    <table>
      <tbody>
        <ParameterRow
          {...defaultRowProps}
          parameter={requiredIntegerParam}
          value={value}
          onChange={setValue}
          onValidationChange={onValidationChange}
        />
      </tbody>
    </table>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
})

/** Focus the field and move on, as the author does when leaving it. */
async function leave(user: ReturnType<typeof userEvent.setup>, field: HTMLElement) {
  await user.click(field)
  await user.tab()
}

describe('ParameterRow required error waits until the field is left (FIELDERR-3)', () => {
  it('shows no required message as the row opens', () => {
    renderRow({
      ...defaultRowProps,
      parameter: requiredStringParam,
      value: '',
    })
    expect(screen.getByTestId('param-row-host')).toBeInTheDocument()

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('leaves a required-empty integer input unmarked as the row opens', () => {
    renderRow({
      ...defaultRowProps,
      parameter: requiredIntegerParam,
      value: '',
    })
    expect(screen.getByTestId('param-input-count')).toBeInTheDocument()

    expect(screen.getByTestId('param-input-count')).not.toHaveAttribute('aria-invalid', 'true')
  })

  it('shows no error once the required field has a value', () => {
    renderRow({
      ...defaultRowProps,
      parameter: requiredStringParam,
      value: 'example.com',
    })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('ParameterRow at-least-one message (SHRUN-13)', () => {
  it('keeps the message back while both patterns are empty and the row was never left', () => {
    renderRow({
      ...defaultRowProps,
      parameter: failPatternParam,
      value: '',
      allValues: { stop_on_pattern: true, pass_pattern: '' },
    })
    expect(screen.getByTestId('param-row-fail_pattern')).toBeInTheDocument()

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows the message once the empty fail pattern is left', async () => {
    const user = userEvent.setup()
    renderRow({
      ...defaultRowProps,
      parameter: failPatternParam,
      value: '',
      allValues: { stop_on_pattern: true, pass_pattern: '' },
    })

    await leave(user, screen.getByRole('textbox', { name: 'Fail pattern' }))

    expect(screen.getByRole('alert')).toHaveTextContent(
      /^Set a pass pattern, a fail pattern or both$/,
    )
  })

  it('shows the label message once a conditionally required row with no message of its own is left', async () => {
    const user = userEvent.setup()
    renderRow({
      ...defaultRowProps,
      parameter: conditionalRowWithoutMessage,
      value: '',
      allValues: { auth_type: 'basic' },
    })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    await leave(user, screen.getByRole('textbox', { name: 'Username' }))

    expect(screen.getByRole('alert')).toHaveTextContent(/^Username is required$/)
  })
})

describe('ParameterRow required message once the field is left (FIELDERR-3)', () => {
  it('shows the message once the empty field is left, marks the box and describes it', async () => {
    const user = userEvent.setup()
    renderRow({
      ...defaultRowProps,
      parameter: requiredStringParam,
      value: '',
    })
    const control = screen.getByRole('textbox', { name: 'Host' })
    expect(screen.queryByTestId('param-error-host')).not.toBeInTheDocument()

    await leave(user, control)

    const message = screen.getByTestId('param-error-host')
    expect(message.textContent).toBe('Host is required')
    expect(message).toHaveAttribute('role', 'alert')
    expect(control).toHaveAttribute('aria-invalid', 'true')
    // The box holds empty text, which a screen reader hears after the error.
    expect(control).toHaveAccessibleDescription('Host is required empty string')
  })

  it('shows the message on an integer row once it is left', async () => {
    const user = userEvent.setup()
    renderRow({
      ...defaultRowProps,
      parameter: requiredIntegerParam,
      value: '',
    })
    const input = screen.getByTestId('param-input-count')
    expect(screen.queryByTestId('param-error-count')).not.toBeInTheDocument()

    await leave(user, input)

    const message = screen.getByTestId('param-error-count')
    expect(message.textContent).toBe('Count is required')
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAccessibleDescription('Count is required')
  })

  it('hangs the message in the value cell, never in the label cell', async () => {
    const user = userEvent.setup()
    renderRow({
      ...defaultRowProps,
      parameter: requiredStringParam,
      value: '',
    })

    await leave(user, screen.getByRole('textbox', { name: 'Host' }))

    const message = screen.getByTestId('param-error-host')
    const valueCell = screen.getByRole('textbox', { name: 'Host' }).closest('td') as HTMLElement
    const labelCell = within(screen.getByTestId('param-row-host'))
      .getByText('Host')
      .closest('td') as HTMLElement
    expect(valueCell).toContainElement(message)
    expect(labelCell).not.toContainElement(message)
  })

  it('clears the message once a value is typed', async () => {
    const user = userEvent.setup()
    const onValidationChange = vi.fn()
    render(<StatefulCountRow initialValue="" onValidationChange={onValidationChange} />)
    await leave(user, screen.getByTestId('param-input-count'))
    expect(screen.getByTestId('param-error-count')).toBeInTheDocument()

    await user.type(screen.getByTestId('param-input-count'), '3')

    expect(screen.queryByTestId('param-error-count')).not.toBeInTheDocument()
    expect(screen.getByTestId('param-input-count')).not.toHaveAttribute('aria-invalid', 'true')
    expect(onValidationChange).toHaveBeenLastCalledWith('count', null)
  })

  it('keeps the message back while an emptied field still has focus, and shows it once the field is left', async () => {
    const user = userEvent.setup()
    render(<StatefulCountRow initialValue={5} onValidationChange={vi.fn()} />)
    expect(screen.queryByTestId('param-error-count')).not.toBeInTheDocument()

    await user.clear(screen.getByTestId('param-input-count'))

    expect(screen.getByTestId('param-input-count')).toHaveFocus()
    expect(screen.queryByTestId('param-error-count')).not.toBeInTheDocument()
    await user.tab()
    expect(screen.getByTestId('param-error-count').textContent).toBe('Count is required')
  })

  it('follows the value once shown: the message comes back on the keystroke that empties the field again', async () => {
    const user = userEvent.setup()
    render(<StatefulCountRow initialValue="" onValidationChange={vi.fn()} />)
    await leave(user, screen.getByTestId('param-input-count'))
    await user.type(screen.getByTestId('param-input-count'), '3')
    expect(screen.queryByTestId('param-error-count')).not.toBeInTheDocument()

    await user.clear(screen.getByTestId('param-input-count'))

    expect(screen.getByTestId('param-input-count')).toHaveFocus()
    expect(screen.getByTestId('param-error-count').textContent).toBe('Count is required')
  })
})
