/**
 * Route Utilities
 *
 * Utility functions and constants for route handling.
 */

import { isSSR } from '@/lib/ssr'

/**
 * Check if user prefers reduced motion
 */
export function prefersReducedMotion(): boolean {
  if (isSSR()) return false
  if (typeof globalThis.matchMedia !== 'function') return false
  const mediaQuery = globalThis.matchMedia('(prefers-reduced-motion: reduce)')
  return mediaQuery?.matches ?? false
}

/**
 * Helper to validate returnUrl to prevent open redirect attacks
 */
export function isValidReturnUrl(url: string): boolean {
  if (!url.startsWith('/')) return false
  if (/\bjavascript\s*:/i.test(url)) return false
  if (url.startsWith('//')) return false
  return true
}

/** A link drawn as a menu item answers Space as well as Enter. */
export function followOnSpace(event: { key: string; preventDefault: () => void; currentTarget: HTMLElement }): void {
  if (event.key !== ' ') return
  event.preventDefault()
  event.currentTarget.click()
}

/** A click that opens the link here; the browser answers any other, such as Ctrl+click. */
export function isPlainClick(
  event: Pick<MouseEvent, 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>,
): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
}

type OpenPage = (href: string) => unknown

// The app sets it with its router, before any page can raise a toast.
let openPageInApp!: OpenPage

/** Lets a link drawn outside the router open its page without loading the app again. */
export function setPageOpener(open: OpenPage): void {
  openPageInApp = open
}

/** Opens the page in the running app. */
export function openPage(href: string): void {
  openPageInApp(href)
}

/**
 * Known route patterns for determining if current path is a 404
 */
const KNOWN_ROUTES = [
  /^\/$/,
  /^\/login$/,
  /^\/dashboard$/,
  /^\/tests$/,
  /^\/tests\/new$/,
  // /tests/:testId currently returns 404 at the router level, but the shell
  // should still render (with sidebar + breadcrumb) so the not-found page
  // does not look like a broken application.
  /^\/tests\/[^/]+$/,
  /^\/suites$/,
  /^\/suites\/new$/,
  /^\/suites\/[^/]+$/,
  /^\/suites\/[^/]+\/edit$/,
  /^\/regressions$/,
  /^\/regressions\/new$/,
  /^\/regressions\/[^/]+$/,
  /^\/regressions\/[^/]+\/edit$/,
  /^\/executions$/,
  /^\/executions\/[^/]+$/,
  /^\/executions\/[^/]+\/live$/,
  /^\/executions\/history\/[^/]+$/,
  /^\/settings(\/(general|environments|variables|network|mcp|server|backup|about))?$/,
  /^\/settings\/general\/(logging|workbench|time-zone|secret-masking)$/,
  /^\/settings\/network\/(ssh-hosts|certificates|proxy)$/,
  /^\/settings\/network\/proxy\/(setup|blocks)$/,
  /^\/workbench$/,
  /^\/workbench\/[^/]+$/,
  /^\/user$/,
  /^\/functions$/,
  /^\/functions\/[^/]+$/,
  /^\/profiles$/,
  /^\/profiles\/new$/,
  /^\/profiles\/[^/]+$/,
  /^\/profiles\/[^/]+\/edit$/,
  /^\/reports$/,
  /^\/reports\/[^/]+$/,
  /^\/artifacts$/,
  /^\/artifacts\/[^/]+$/,
]

/**
 * Check if a pathname matches a known route
 */
export function isKnownRoute(pathname: string): boolean {
  return KNOWN_ROUTES.some((pattern) => pattern.test(pathname))
}
