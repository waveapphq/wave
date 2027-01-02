/** REQ-5.2.1.23: the choices a run resets with, kept by "Don't ask again" or asked for each time. */

import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ResetSessionDialog } from '@/features/workbench/common/canvas/dialogs/reset-session-dialog'
import { useRunWindows, type AskBeforeRun, type RunGo } from '@/features/workbench/live/use-run-windows'
import { useCanvasOptionsStore } from '@/features/workbench/stores/canvas-options-store'

vi.mock('@/features/workbench/api/workbench', () => ({ workbenchApi: {} }))

const onReset = vi.fn()
let ask: AskBeforeRun

/** The Workbench's Reset window over a last run with something to reset. */
function Windows() {
  const { askBeforeRun, resetDialog } = useRunWindows({ canReset: true, fileCount: 2, onReset })
  ask = askBeforeRun
  return createElement(ResetSessionDialog, { ...resetDialog, entityKind: 'test' })
}

/** Starts a run; `went` gets its go once it has one. */
async function startRun() {
  const went = vi.fn<(go: RunGo) => void>()
  await act(async () => {
    void ask('run', { replacesFiles: true }).then(went)
  })
  return went
}
const resetWindow = () => screen.queryByRole('alertdialog', { name: 'Reset Session?' })
const box = (name: RegExp) => screen.getByRole('checkbox', { name })
const confirm = () => userEvent.click(screen.getByRole('button', { name: 'Reset and Run' }))

beforeEach(() => {
  onReset.mockReset()
  useCanvasOptionsStore.getState().clear()
  useCanvasOptionsStore.getState().setRuntimeOptions({ resetStateOnRun: true })
  render(createElement(Windows))
})

describe('a run with Reset State on Run on', () => {
  const CHOICES = { consoleLogs: false, variableValues: true, inputValues: false, files: true }

  it("goes on at once with the choices kept by Don't ask again", async () => {
    const first = await startRun()
    expect(resetWindow()).toBeInTheDocument()
    await userEvent.click(box(/^Console Logs/))
    await userEvent.click(box(/^Don't ask again until this Test is closed$/))
    expect(first).not.toHaveBeenCalled()
    await confirm()
    expect(first).toHaveBeenCalledExactlyOnceWith({ reset: CHOICES })

    const second = await startRun()
    expect(resetWindow()).not.toBeInTheDocument()
    expect(second).toHaveBeenCalledExactlyOnceWith({ reset: CHOICES })
    expect(onReset).not.toHaveBeenCalled()
  })

  it("asks again on the next run without Don't ask again", async () => {
    const first = await startRun()
    await userEvent.click(box(/^Console Logs/))
    await confirm()
    expect(first).toHaveBeenCalledExactlyOnceWith({ reset: CHOICES })
    expect(resetWindow()).not.toBeInTheDocument()

    const second = await startRun()
    expect(resetWindow()).toBeInTheDocument()
    expect(second).not.toHaveBeenCalled()
    expect(box(/^Console Logs/)).toBeChecked()
  })
})
