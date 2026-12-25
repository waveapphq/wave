/** useFieldSheets tests: the question a field asks before its editors go away (SAVE-1). */

import { describe, it, expect, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'

import { useFieldSheets } from '@/features/workbench/common/element-config/parameters/use-field-sheets'

// The field's expression editor is open with unsaved changes; no Edit value sheet or file picker is.
vi.mock('@/components/shared/child-editors/child-editor-scope', () => ({
  useChildEditorRegistry: () => ({ unsavedRows: () => true }),
}))

describe('useFieldSheets - Keep Editing', () => {
  it("moves no focus when none of the field's own sheets is open", () => {
    const { result } = renderHook(() => useFieldSheets('Destination'))
    const refocus = vi.fn()
    result.current.value.ref.current = { refocus }
    result.current.picker.ref.current = { refocus }
    const run = vi.fn()
    act(() => result.current.takeAway(run))
    expect(result.current.question.open).toBe(true)

    act(() => result.current.question.onKeepEditing())

    expect(result.current.question.open).toBe(false)
    expect(refocus).not.toHaveBeenCalled()
    expect(run).not.toHaveBeenCalled()
  })
})
