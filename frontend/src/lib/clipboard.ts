/**
 * Clipboard copy that works in insecure contexts (plain-HTTP LAN origins),
 * where navigator.clipboard is not exposed.
 */

export async function copyText(text: string): Promise<boolean> {
  // Resolved at call time so tests stubbing the global keep working.
  if (typeof navigator.clipboard?.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Rejection (e.g. permission denial) falls through to the legacy path.
    }
  }
  return legacyCopy(text)
}

// The legacy command API is the only copy path insecure contexts expose.
interface LegacyCommandDocument {
  execCommand(commandId: string): boolean
}

function legacyCopy(text: string): boolean {
  // First in line, so no other copy handler can put the page's selection there.
  const putText = (event: ClipboardEvent) => {
    event.preventDefault()
    event.stopImmediatePropagation()
    event.clipboardData!.setData('text/plain', text)
  }
  const selection = getSelection()!
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection
  // Some browsers send no copy event while nothing is selected.
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  globalThis.addEventListener('copy', putText, { capture: true })
  let copied: boolean
  try {
    textarea.select()
    copied = (document as unknown as LegacyCommandDocument).execCommand('copy')
  } catch {
    copied = false
  }
  globalThis.removeEventListener('copy', putText, { capture: true })
  textarea.remove()
  if (anchorNode && focusNode) selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset)
  return copied
}
