/** The frame of the four Settings > General pages (SETTINGS-14): title, Cancel and Save, and a failed read. */

import type { ReactNode } from 'react'
import { SectionError } from '@/features/settings/components/section-error'
import { SettingsSectionHeader } from '@/features/settings/components/settings-section-header'
import type { PageReadStatus } from '@/features/settings/container/use-activation-read'

interface StagedPage {
  dirty: boolean
  saving: boolean
  cancel: () => void
  save: () => void
}

/** What a General page's hook gives its frame and the unsaved-changes guard. */
export interface GeneralPageState extends StagedPage {
  status: PageReadStatus
  /** The API's reason, set while the read stands failed. */
  error?: string
  retry: () => void
}

/** The same for a page with no server read. */
export interface LocalPageState extends StagedPage {
  status: 'loaded'
  error?: undefined
}

export interface GeneralPageProps {
  title: string
  subtitle?: string
  page: GeneralPageState | LocalPageState
  children: ReactNode
  'data-testid': string
}

export function GeneralPage({ title, subtitle, page, children, 'data-testid': testId }: Readonly<GeneralPageProps>) {
  if (page.error !== undefined) {
    return (
      <div data-testid={testId} className="space-y-6">
        <SettingsSectionHeader title={title} />
        <SectionError message={page.error} onRetry={page.retry} />
      </div>
    )
  }

  // Cancel and Save appear once the first read has loaded.
  const loaded = page.status === 'loaded'
  return (
    <div data-testid={testId}>
      <SettingsSectionHeader
        title={title}
        dirty={page.dirty}
        saving={page.saving}
        onCancel={loaded ? page.cancel : undefined}
        onSave={loaded ? page.save : undefined}
      />
      {subtitle ? <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p> : null}
      <div className="mt-4">{children}</div>
    </div>
  )
}
