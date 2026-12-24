/**
 * MetricCard Component
 *
 * V-DASH-01, V-DASH-02: Dashboard metric cards
 * DASH-1: Four summary cards: Tests, Suites, Regressions, Recent Executions
 *
 * Displays a metric with label, count, and subtitle.
 * Supports interactive mode, loading state, and custom styling.
 */

import { type HTMLAttributes, type ReactNode } from 'react'
import {
  FlaskConical,
  Folder,
  Layers,
  Play,
  type LucideIcon,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { cn } from '@/lib/utils'

export type MetricCardSubtitleVariant = 'muted' | 'success' | 'error' | 'warning'

export interface MetricCardProps extends HTMLAttributes<HTMLElement> {
  /** Card label (e.g., "Tests", "Suites") */
  label: string
  /** Numeric count value */
  count: number
  /** Subtitle content - can be string or styled ReactNode for bi-colored text (optional) */
  subtitle?: ReactNode
  /** Subtitle color variant */
  subtitleVariant?: MetricCardSubtitleVariant
  /** Icon name for the card */
  icon?: 'flask' | 'folder' | 'layers' | 'play'
  /** The page the whole card opens; the card is then a link. */
  href?: string
  /** Show loading skeleton state */
  loading?: boolean
  /** data-testid for testing */
  testId: string
}

const iconMap: Record<string, LucideIcon> = {
  flask: FlaskConical,
  folder: Folder,
  layers: Layers,
  play: Play,
}

const subtitleVariantClasses: Record<MetricCardSubtitleVariant, string> = {
  muted: 'text-muted',
  success: 'text-success',
  error: 'text-error',
  warning: 'text-warning',
}

export function MetricCard({
  label,
  count,
  subtitle,
  subtitleVariant = 'muted',
  icon,
  href,
  loading = false,
  testId,
  className = '',
  ...props
}: Readonly<MetricCardProps>) {
  const formattedCount = count.toLocaleString()

  const baseClasses = cn(
    'card',
    'flex',
    'flex-col',
    'rounded-lg',
    'border',
    'bg-card',
    'px-4',
    'py-3',
    'transition-shadow',
    'motion-reduce:transition-none',
    href && 'cursor-pointer hover:shadow-md',
    className
  )

  const loadingProps = loading ? { 'aria-busy': 'true' as const } : {}

  const IconComponent = icon ? iconMap[icon] : null

  const cardProps = {
    'data-testid': testId,
    className: baseClasses,
    'aria-label': `${label}: ${formattedCount}`,
    ...loadingProps,
    ...props,
  }
  const content = loading ? (
      <>
        <span className="text-base text-secondary">{label}</span>
        <div data-skeleton className="animate-pulse bg-subtle rounded h-8 w-16 my-1" />
        <div data-skeleton className="animate-pulse bg-subtle rounded h-4 w-24" />
      </>
    ) : (
      <>
        {IconComponent && (
          <span data-metric-icon className="text-muted mb-1">
            <IconComponent size={18} strokeWidth={2} />
          </span>
        )}
        <span className="text-base text-secondary">{label}</span>
        <div className="flex items-baseline gap-3 mt-1">
          <span
            data-testid="metric-count"
            className="text-5xl font-semibold"
            aria-hidden="true"
          >
            {formattedCount}
          </span>
          {subtitle && (
            <span
              data-testid="metric-subtitle"
              className={cn('text-sm', subtitleVariantClasses[subtitleVariant])}
            >
              {subtitle}
            </span>
          )}
        </div>
      </>
    )

  if (href) {
    return (
      <Link to={href} {...cardProps}>
        {content}
      </Link>
    )
  }
  return <article {...cardProps}>{content}</article>
}
