/**
 * Preload Registry - REQ-5.2.1.2 Client-side routing with navigation history
 *
 * Manages predictive preloading of route components based on navigation patterns.
 * Supports priority-based preloading for optimized user experience.
 */

import { useCallback, useEffect } from 'react'
import { useLocation } from 'react-router-dom'

// Registry of lazy-loaded components and their preload functions
type PreloadFunction = () => Promise<unknown>
const preloadFunctions = new Map<string, PreloadFunction>()
const preloadedComponents = new Set<string>()

/**
 * Register a component's preload function
 */
export function registerPreloadFunction(componentName: string, preloadFn: PreloadFunction): void {
  preloadFunctions.set(componentName, preloadFn)
}

/** Loads a registered component once; a failed load can be tried again. */
function preload(componentName: string): void {
  const preloadFn = preloadFunctions.get(componentName)
  if (preloadFn && !preloadedComponents.has(componentName)) {
    preloadedComponents.add(componentName)
    preloadFn().catch(() => {
      preloadedComponents.delete(componentName)
    })
  }
}

/** Loads a component now, or once the browser is idle. */
function preloadWithPriority(componentName: string, priority: 'high' | 'low'): void {
  if (priority === 'high') preload(componentName)
  else requestIdleCallback(() => preload(componentName))
}

/**
 * Hook for managing route preloading
 */
export function usePreloadRegistry() {
  const location = useLocation()

  /**
   * Register a preload hint for future use
   */
  const registerPreloadHint = useCallback((_hint: { from: string; to: string; priority: 'high' | 'low' }) => {
    // Store hint for future navigation pattern prediction
    // This could be stored in localStorage or a context for persistence
  }, [])

  // Predictive preloading based on current location
  useEffect(() => {
    const pathname = location.pathname

    // On list pages, preload detail pages
    if (pathname === '/tests') {
      preload('test-detail')
      preloadWithPriority('test-create', 'low')
    } else if (pathname === '/suites') {
      preload('suite-detail')
      preloadWithPriority('suite-create', 'low')
    } else if (pathname === '/executions') {
      preload('execution-detail')
    }

    // On detail pages, preload related pages
    if (/^\/tests\/[^/]+$/.exec(pathname)) {
      preload('test-edit')
    } else if (/^\/executions\/[^/]+$/.exec(pathname)) {
      preload('execution-live')
    }
  }, [location.pathname])

  return {
    preloadDetailPage: preload,
    preloadEditPage: preload,
    preloadLivePage: preload,
    preloadRoute: preload,
    preloadWithPriority,
    registerPreloadHint,
  }
}

// Polyfill for requestIdleCallback - use built-in type or fallback
// The ternary branches are evaluated at module load time based on environment
const requestIdleCallback: (callback: () => void) => number =
  globalThis.window !== undefined && 'requestIdleCallback' in globalThis.window
    ? (callback: () => void) => globalThis.window.requestIdleCallback(() => callback())
    : (callback: () => void) => globalThis.window.setTimeout(callback, 1) as unknown as number
