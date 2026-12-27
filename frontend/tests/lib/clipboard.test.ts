import { describe, it, expect, vi, afterEach } from 'vitest'

import { copyText } from '@/lib/clipboard'

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')

function setClipboard(value: unknown) {
  Object.defineProperty(navigator, 'clipboard', {
    value,
    configurable: true,
    writable: true,
  })
}

function setExecCommand(impl: (command: string) => boolean) {
  document.execCommand = vi.fn(impl)
}

afterEach(() => {
  if (originalClipboard) {
    Object.defineProperty(navigator, 'clipboard', originalClipboard)
  }
  delete (document as { execCommand?: unknown }).execCommand
  vi.restoreAllMocks()
})

describe('copyText', () => {
  it('copies via navigator.clipboard when available and resolves true', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
    setClipboard({ writeText })
    setExecCommand(() => true)

    await expect(copyText('hello')).resolves.toBe(true)
    expect(writeText).toHaveBeenCalledWith('hello')
    expect(document.execCommand).not.toHaveBeenCalled()
  })

  it('falls back to execCommand when the native write rejects', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockRejectedValue(new Error('denied'))
    setClipboard({ writeText })
    let textareaValue: string | undefined
    setExecCommand(() => {
      textareaValue = document.querySelector('textarea')?.value
      return true
    })

    await expect(copyText('fallback text')).resolves.toBe(true)
    expect(writeText).toHaveBeenCalledWith('fallback text')
    expect(document.execCommand).toHaveBeenCalledWith('copy')
    expect(textareaValue).toBe('fallback text')
    expect(document.querySelector('textarea')).toBeNull()
  })

  it('falls back to execCommand when the clipboard API is absent', async () => {
    // Insecure contexts (plain-HTTP LAN origins) do not expose navigator.clipboard.
    setClipboard(undefined)
    setExecCommand(() => true)

    await expect(copyText('lan copy')).resolves.toBe(true)
    expect(document.execCommand).toHaveBeenCalledWith('copy')
  })

  it('resolves false when execCommand reports failure', async () => {
    setClipboard(undefined)
    setExecCommand(() => false)

    await expect(copyText('nope')).resolves.toBe(false)
    expect(document.querySelector('textarea')).toBeNull()
  })

  it('resolves false when execCommand is unavailable', async () => {
    setClipboard(undefined)

    await expect(copyText('no exec')).resolves.toBe(false)
    expect(document.querySelector('textarea')).toBeNull()
  })

  it('copies the text given while an open menu keeps the focus and the page has a selection', async () => {
    setClipboard(undefined)
    const page = document.createElement('div')
    page.innerHTML = '<p>only this part</p><div role="menu"><button>Copy Row</button></div>'
    document.body.append(page)
    const menu = page.querySelector<HTMLElement>('[role="menu"]')!
    const item = page.querySelector('button')!
    // An open menu takes the focus back from anything outside it.
    const keepFocus = (event: FocusEvent) => {
      if (!menu.contains(event.target as Node)) item.focus()
    }
    document.addEventListener('focusin', keepFocus)
    let clipboard = ''
    // As a browser copies: what a copy listener sets, else the focused field's selection, else the page's.
    setExecCommand(() => {
      const focused = document.activeElement
      const selected =
        focused instanceof HTMLTextAreaElement
          ? focused.value.slice(focused.selectionStart, focused.selectionEnd)
          : String(getSelection())
      const data = new Map<string, string>()
      const event = Object.assign(new Event('copy', { bubbles: true, cancelable: true }), {
        clipboardData: { setData: (type: string, value: string) => data.set(type, value) },
      })
      clipboard = focused!.dispatchEvent(event) ? selected : (data.get('text/plain') ?? '')
      return true
    })
    try {
      item.focus()
      getSelection()!.selectAllChildren(page.querySelector('p')!)
      expect(document.activeElement).toBe(item)
      expect(String(getSelection())).toBe('only this part')

      await expect(copyText('the whole row')).resolves.toBe(true)
      expect(clipboard).toBe('the whole row')
      expect(document.querySelector('textarea')).toBeNull()
    } finally {
      document.removeEventListener('focusin', keepFocus)
      getSelection()!.removeAllRanges()
      page.remove()
    }
  })
})
