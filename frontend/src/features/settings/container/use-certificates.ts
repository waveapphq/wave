/**
 * useCertificates Hook (REQ-4.5.16)
 *
 * Drives the Certificates page: reads the settings and the built-in list together
 * on activation while clean, stages the public source, additions and removals,
 * and writes them as one change set on Save.
 */

import { useCallback, useState } from 'react'
import {
  fetchBuiltInCertificates,
  fetchCertificates,
  saveCertificates,
  type CertificateDetail,
  type CertificateRow,
  type CertificateSettings,
  type CertificatesChange,
  type CertificatesView,
  type ParsedCertificate,
  type PublicSource,
  type StagedCertificateRow,
} from '@/features/settings/api/certificates'
import {
  useActivationRead,
  type PageReadStatus,
} from '@/features/settings/container/use-activation-read'
import { useStagedRows, type StagedRowsChange } from '@/features/settings/container/use-staged-rows'

export interface UseCertificatesResult {
  status: PageReadStatus
  error?: string
  settings: CertificateSettings
  publicSource: PublicSource
  builtin: CertificateRow[]
  additional: StagedCertificateRow[]
  dirty: boolean
  saving: boolean
  setPublicSource: (value: PublicSource) => void
  addCertificates: (list: ParsedCertificate[]) => void
  removeCertificates: (ids: string[]) => void
  cancel: () => void
  save: () => void
  retry: () => void
}

type StagedAddition = StagedCertificateRow & { staged: true; pem: string; detail: CertificateDetail }

const DEFAULT_SETTINGS: CertificateSettings = {
  public_source: 'builtin',
  builtin: { label: '', count: 0 },
  host_store: { path: null, count: 0, last_changed: null },
}
const NO_ROWS: CertificateRow[] = []

/** Both reads are primary: either failing fails the page. */
function readPage(): Promise<[CertificatesView, CertificateRow[]]> {
  return Promise.all([fetchCertificates(), fetchBuiltInCertificates()])
}

// A parse result names no organization; the Additional Certificates table shows none.
function toStagedRow({ id, name, type, expires, pem, detail }: ParsedCertificate): StagedAddition {
  return { id, name, organization: '', type, expires, staged: true, pem, detail }
}

function sendChange({ field, additions, removed }: StagedRowsChange<PublicSource, StagedAddition>, saved: PublicSource) {
  const change: CertificatesChange = { add: additions.map((row) => row.pem), remove: removed }
  if (field !== saved) change.public_source = field
  return saveCertificates(change)
}

export function useCertificates(active: boolean): UseCertificatesResult {
  const [saved, setSaved] = useState<CertificatesView | undefined>()
  const [builtin, setBuiltin] = useState<CertificateRow[]>(NO_ROWS)

  const settings = saved?.settings ?? DEFAULT_SETTINGS
  const savedRows = saved?.additional ?? NO_ROWS
  const savedSource = settings.public_source

  const send = useCallback(
    (change: StagedRowsChange<PublicSource, StagedAddition>) => sendChange(change, savedSource),
    [savedSource],
  )

  const staged = useStagedRows<CertificatesView, StagedCertificateRow, StagedAddition, PublicSource>({
    savedRows,
    savedField: savedSource,
    send,
    onSaved: setSaved,
    failureTitle: 'Could Not Save Certificates',
  })
  const { addRows, cancel } = staged

  const applyRead = useCallback(
    ([view, rows]: [CertificatesView, CertificateRow[]]) => {
      setSaved(view)
      cancel()
      setBuiltin(rows)
    },
    [cancel],
  )
  const { status, error, retry } = useActivationRead(active, staged.dirty, readPage, applyRead)

  // Adding back a removed saved certificate undoes the removal.
  const addCertificates = useCallback(
    (list: ParsedCertificate[]) => {
      addRows(list.map(toStagedRow))
    },
    [addRows],
  )

  return {
    status,
    error,
    settings,
    publicSource: staged.field,
    builtin,
    additional: staged.rows,
    dirty: staged.dirty,
    saving: staged.saving,
    setPublicSource: staged.setField,
    addCertificates,
    removeCertificates: staged.removeRows,
    cancel,
    save: staged.save,
    retry,
  }
}
