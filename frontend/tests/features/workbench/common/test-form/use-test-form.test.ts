/** useTestForm tests: Test details that arrive after the dialog closed. */

import { describe, it, expect, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'

vi.mock('@/features/tests/api/crud', () => ({
  fetchTest: vi.fn(),
  fetchTestsTags: vi.fn(async () => []),
}))

import { fetchTest } from '@/features/tests/api/crud'
import { useTestForm } from '@/features/workbench/common/test-form/use-test-form'
import type { TestFormDialogProps } from '@/features/workbench/common/test-form/types'

const PROPS: TestFormDialogProps = {
  isOpen: true,
  onClose: vi.fn(),
  onSave: vi.fn(),
  mode: 'edit-metadata',
  testId: 'test-123',
  initialValues: { name: 'Login', description: 'As listed', tags: ['smoke'] },
}

describe('useTestForm - closed before the Test details arrive', () => {
  async function closeBeforeAnswer() {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    let answer!: (details: unknown) => void
    let fail!: (reason: Error) => void
    vi.mocked(fetchTest).mockReturnValue(
      new Promise((resolve, reject) => {
        answer = resolve as typeof answer
        fail = reject
      }),
    )
    const { result, rerender } = renderHook((props: TestFormDialogProps) => useTestForm(props), { initialProps: PROPS })
    await act(async () => rerender({ ...PROPS, isOpen: false }))
    const { description, tags, apiError, testDetailsLoading } = result.current
    return { result, before: { description, tags, apiError, testDetailsLoading }, answer, fail, consoleError }
  }

  it('an answer leaves the form as it was', async () => {
    const { result, before, answer, consoleError } = await closeBeforeAnswer()
    expect(before.description).toBe('As listed')

    await act(async () => answer({ description: 'As stored', metadata: { tags: ['late'] } }))

    expect(result.current).toMatchObject(before)
    expect(consoleError).not.toHaveBeenCalled()
  })

  it('a failure leaves the form as it was and logs nothing', async () => {
    const { result, before, fail, consoleError } = await closeBeforeAnswer()

    await act(async () => fail(new Error('Service Unavailable')))

    expect(consoleError).not.toHaveBeenCalled()
    expect(result.current).toMatchObject(before)
  })
})
