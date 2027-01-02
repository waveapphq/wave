/** REQ-4.7.17: the window that offers saved defaults to the open canvas. */

import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ApplyDefaultsDialog } from '@/features/settings/components/apply-defaults-dialog'

type Open = NonNullable<Parameters<typeof ApplyDefaultsDialog>[0]['openEntity']>
const REST = 'Applying replaces its current runtime and console options with the new defaults.'

function show(openEntity: Open) {
  const calls = { onCancel: vi.fn(), onSaveOnly: vi.fn(), onSaveAndApply: vi.fn() }
  render(<ApplyDefaultsDialog isOpen openEntity={openEntity} {...calls} />)
  return calls
}

describe('ApplyDefaultsDialog', () => {
  it.each<[string, Open, string, string]>([
    ['a Test', { kind: 'test', name: 'Orders' }, 'Apply to the Open Test?', '"Orders" is open in the Workbench.'],
    ['a Function', { kind: 'function', name: 'Check' }, 'Apply to the Open Function?', '"Check" is open in the Workbench.'],
    ['a Test never saved', { kind: 'test', name: null }, 'Apply to the Open Test?', 'This Test is open in the Workbench.'],
  ])('names %s', (_case, entity, title, sentence) => {
    show(entity)
    expect(screen.getByRole('alertdialog', { name: title })).toHaveAccessibleDescription(`${sentence} ${REST}`)
  })

  it.each([
    ['Cancel', 'onCancel'],
    ['Save Only', 'onSaveOnly'],
    ['Save and Apply', 'onSaveAndApply'],
  ] as const)('%s does only its own part', async (name, key) => {
    const calls = show({ kind: 'test', name: 'Orders' })
    await userEvent.click(screen.getByRole('button', { name }))
    expect(calls[key]).toHaveBeenCalledTimes(1)
    const others = Object.entries(calls).filter(([other]) => other !== key)
    if (name === 'Cancel') others.forEach(([, call]) => expect(call).not.toHaveBeenCalled())
    else expect(name === 'Save Only' ? calls.onSaveAndApply : calls.onSaveOnly).not.toHaveBeenCalled()
  })

  it('takes Escape as Cancel', async () => {
    const calls = show({ kind: 'test', name: 'Orders' })
    await userEvent.keyboard('{Escape}')
    expect(calls.onCancel).toHaveBeenCalledTimes(1)
    expect(calls.onSaveOnly).not.toHaveBeenCalled()
  })
})
