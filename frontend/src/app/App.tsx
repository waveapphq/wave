/**
 * Application Root Component
 *
 * REQ-5.2.1.1: React 19 application with Vite build system
 * REQ-5.2.1.2: Client-side routing with navigation history
 * REQ-5.2.1.5: Zustand state management stores
 * REQ-5.2.1.8: Light and dark theme support with system preference detection
 * REQ-5.2.1.19: Toast notifications for user feedback
 * REQ-5.2.1.22: Error boundaries with recovery options
 *
 * This component wires together:
 * - ThemeProvider for light/dark mode support
 * - ToastProvider and ToastContainer for notifications
 * - ErrorBoundary for error handling
 * - AppRouterProvider for client-side routing
 * - AccidentalCloseGuard for preventing accidental page close
 */

import { useCallback, useEffect } from 'react'
import { ThemeProvider } from '@/design-system/theme-provider'
import { ToastProvider, ToastContainer, useToast } from '@/components/ui/toast'
import { ErrorBoundary } from '@/components/ui/error-boundary'
import { ConnectionStatusBanner } from '@/components/connection-status-banner'
import { SessionContinuity } from '@/features/workbench/session-continuity'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { startMaskingSettingsHydration, useMaskingSettingsStore } from '@/stores/masking-settings-store'
import { startSshHostPolicyHydration, useSshHostPolicyStore } from '@/stores/ssh-host-policy-store'
import { startWorkbenchDefaultsHydration, useWorkbenchDefaultsStore } from '@/stores/workbench-defaults-store'
import { useDataEpoch } from '@/services/connection-monitor'
import { AppRouterProvider } from './router'

/** Asks before a close or refresh only while the Workbench has unsaved changes (REQ-5.2.1.22). */
function AccidentalCloseGuard() {
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      const { isDirty, dirtyConfigNodeIds } = useWorkflowStore.getState()
      if (isDirty || dirtyConfigNodeIds.length > 0) e.preventDefault()
    }

    globalThis.addEventListener('beforeunload', handleBeforeUnload)
    return () => globalThis.removeEventListener('beforeunload', handleBeforeUnload)
  }, [])

  return null
}

/** Loads at startup the settings the canvas reads: secret-reveal flags, the host key policy and the Workbench defaults. */
function SettingsHydration() {
  const { error: toastError } = useToast()
  const dataEpoch = useDataEpoch()

  const reportMasking = useCallback(
    (reason: string) => {
      toastError(reason, 'Could Not Load Masking Settings')
    },
    [toastError],
  )

  // REQ-3.1.3.17: after a failed read, the masking settings are read again each time the connection to WAVE comes back.
  useEffect(() => {
    if (dataEpoch > 0 && useMaskingSettingsStore.getState().loadError === undefined) return
    startMaskingSettingsHydration(reportMasking)
  }, [dataEpoch, reportMasking])

  const reportPolicy = useCallback(
    (reason: string) => {
      toastError(reason, 'Could Not Load Host Key Policy')
    },
    [toastError],
  )

  // REQ-4.5.14: after a failed read, the policy is read again each time the connection to WAVE comes back.
  useEffect(() => {
    if (dataEpoch > 0 && useSshHostPolicyStore.getState().loadError === undefined) return
    startSshHostPolicyHydration(reportPolicy)
  }, [dataEpoch, reportPolicy])

  const reportDefaults = useCallback(
    (reason: string) => {
      toastError(reason, 'Could Not Load Workbench Defaults')
    },
    [toastError],
  )

  // REQ-4.7.17: after a failed read, the defaults are read again each time the connection to WAVE comes back.
  useEffect(() => {
    if (dataEpoch > 0 && useWorkbenchDefaultsStore.getState().loadError === undefined) return
    startWorkbenchDefaultsHydration(reportDefaults)
  }, [dataEpoch, reportDefaults])

  return null
}

function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <SettingsHydration />
        <ConnectionStatusBanner />
        <ErrorBoundary level="root">
          <AccidentalCloseGuard />
          <SessionContinuity />
          <AppRouterProvider />
        </ErrorBoundary>
        <ToastContainer />
      </ToastProvider>
    </ThemeProvider>
  )
}

export default App
