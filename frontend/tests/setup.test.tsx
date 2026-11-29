// What one test leaves behind for the next one in its file, and navigation outside a router.

import { describe, it, expect, vi } from 'vitest'
import { render, renderHook } from '@testing-library/react'
import { Link, useNavigate } from 'react-router-dom'

const clock = { now: () => 'real' }

describe('mocks between two tests', () => {
  const answer = vi.fn(() => 'original')

  it('a mock takes the implementation a test gives it', () => {
    expect(answer()).toBe('original')
    answer.mockReturnValue('changed')
    expect(answer()).toBe('changed')
  })

  it('a mock implementation set in one test is gone in the next', () => {
    expect(answer()).toBe('original')
  })

  it('a spy replaces the method of an object', () => {
    expect(clock.now()).toBe('real')
    vi.spyOn(clock, 'now').mockReturnValue('spied')
    expect(clock.now()).toBe('spied')
  })

  it('a method spied on in one test is the real one in the next', () => {
    expect(clock.now()).toBe('real')
  })
})

describe('globals between two tests', () => {
  const ratio = globalThis.devicePixelRatio

  it('a global takes the value a test stubs', () => {
    vi.stubGlobal('devicePixelRatio', ratio + 2)
    expect(globalThis.devicePixelRatio).toBe(ratio + 2)
  })

  it('a global stubbed in one test is back in the next', () => {
    expect(globalThis.devicePixelRatio).toBe(ratio)
  })
})

describe('navigation outside a router', () => {
  it('useNavigate throws', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => renderHook(() => useNavigate())).toThrow(
      /^useNavigate\(\) may be used only in the context of a <Router> component\.$/
    )
    consoleError.mockRestore()
  })

  it('Link throws', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => render(<Link to="/tests">Tests</Link>)).toThrow(TypeError)
    consoleError.mockRestore()
  })
})

describe('modules between two tests', () => {
  const loadStore = async () => (await import('@/stores/viewport-store')).useViewportStore

  it('a module takes the value a test sets', async () => {
    const store = await loadStore()
    expect(store.getState().width).not.toBe(123)
    store.setState({ width: 123 })
    expect(store.getState().width).toBe(123)
  })

  it('a module-level value set in one test is still there in the next', async () => {
    expect((await loadStore()).getState().width).toBe(123)
  })
})

describe('fetch between two tests', () => {
  it('a test can replace the global fetch', async () => {
    global.fetch = vi.fn(async () => new Response('answered'))
    expect(await (await fetch('/api/v1/tests')).text()).toBe('answered')
  })

  it('an unmocked call is refused again in the next test', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const message = `[UNMOCKED FETCH] Test made a real API call to: /api/v1/tests

This is a test isolation violation. Frontend unit tests must NEVER call real APIs.
Fix: Mock this API call using vi.mock() or vi.spyOn() before running the test.`

    await expect(fetch('/api/v1/tests')).rejects.toThrow(message)
    expect(consoleError.mock.calls).toEqual([[message]])
    consoleError.mockRestore()
  })
})
