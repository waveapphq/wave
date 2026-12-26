/** Error card at the top of the app; no router part, since the router may be what failed (REQ-5.2.1.22). */

import { Component, type ReactNode } from 'react'
import { FailureCard } from '@/components/shared/page-blocked-card'
import { Button } from '@/components/ui/button'

interface ErrorFallbackProps {
  details: string
  onRetry: () => void
}

function ErrorFallback({ details, onRetry }: Readonly<ErrorFallbackProps>): ReactNode {
  return (
    <div className="flex min-h-screen bg-background p-4">
      <FailureCard
        testId="error-boundary"
        title="This section encountered an error."
        details={details}
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={onRetry}>
              Try Again
            </Button>
            <Button variant="primary" size="sm" onClick={() => globalThis.location.reload()}>
              Reload Page
            </Button>
          </>
        }
      />
    </div>
  )
}

export interface ErrorBoundaryProps {
  children: ReactNode
}

interface ErrorBoundaryState {
  details: string | null
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { details: null }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { details: String(error) }
  }

  private readonly retry = () => this.setState({ details: null })

  render() {
    const { details } = this.state
    if (details === null) return this.props.children
    return <ErrorFallback details={details} onRetry={this.retry} />
  }
}
