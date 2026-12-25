import { useEffect } from 'react'

/** Radix marks the page behind an open modal layer with this attribute, and unmarks it when the last one ends. */
const MODAL_LAYER_OPEN = '[data-aria-hidden]'

function releaseModalLock() {
  if (!document.querySelector(MODAL_LAYER_OPEN)) document.body.style.pointerEvents = ''
}

/** Inside a menu: frees the page's clicks when the menu fades out after the window it opened has closed, which Radix does not do. */
export function ModalLockRelease() {
  useEffect(
    () => () => {
      // Every layer that ends in this commit has unmarked the page by then.
      queueMicrotask(releaseModalLock)
    },
    [],
  )
  return null
}
