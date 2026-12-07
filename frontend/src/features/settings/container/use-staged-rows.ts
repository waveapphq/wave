/** Staged table rows of a Settings page, saved as one change set (REQ-4.7.16, SETTINGS-18). */

import { useCallback, useMemo, useState } from 'react'
import { useFailureToast } from '@/hooks/use-failure-toast'

interface Row {
  id: string
}

/** What a Save sends: the staged field, the staged additions and the removed saved row ids. */
export interface StagedRowsChange<F, A> {
  field: F
  additions: A[]
  removed: string[]
}

export interface StagedRowsOptions<V, R extends Row, A extends R, F> {
  /** The saved rows; empty until the page's first read answers. */
  savedRows: R[]
  /** The saved value of the page's one staged field. */
  savedField: F
  /** The page's compare rule for the staged field; without it the field differs when it is another value. */
  fieldDiffers?: (saved: F, staged: F) => boolean
  /** Writes the change set and resolves the page's new view. */
  send: (change: StagedRowsChange<F, A>) => Promise<V>
  /** Takes the new view once a Save answers; the staged edits are already cleared. */
  onSaved: (view: V) => void
  failureTitle: string
}

export interface StagedRows<R extends Row, A extends R, F> {
  field: F
  /** The saved rows not removed, then the staged additions. */
  rows: R[]
  dirty: boolean
  saving: boolean
  setField: (value: F) => void
  /** Stages new rows; a removed saved row added back is restored, and a row already shown is skipped. */
  addRows: (list: A[]) => void
  removeRows: (ids: string[]) => void
  /** Drops every staged edit. */
  cancel: () => void
  /** Sends the change set; a failure is reported in a toast and keeps the staged edits. */
  save: () => void
}

const NO_IDS: ReadonlySet<string> = new Set()

function valueDiffers<F>(saved: F, staged: F): boolean {
  return staged !== saved
}

export function useStagedRows<V, R extends Row, A extends R, F>({
  savedRows,
  savedField,
  fieldDiffers = valueDiffers,
  send,
  onSaved,
  failureTitle,
}: StagedRowsOptions<V, R, A, F>): StagedRows<R, A, F> {
  const { report } = useFailureToast(failureTitle)
  const [stagedField, setStagedField] = useState<{ value: F } | undefined>()
  const [additions, setAdditions] = useState<A[]>([])
  const [removed, setRemoved] = useState<ReadonlySet<string>>(NO_IDS)
  const [saving, setSaving] = useState(false)

  const field = stagedField ? stagedField.value : savedField
  const dirty = fieldDiffers(savedField, field) || additions.length > 0 || removed.size > 0

  const savedIds = useMemo(() => new Set(savedRows.map((row) => row.id)), [savedRows])

  const rows = useMemo(
    () => [...savedRows.filter((row) => !removed.has(row.id)), ...additions],
    [savedRows, additions, removed],
  )

  const setField = useCallback((value: F) => {
    setStagedField({ value })
  }, [])

  const addRows = useCallback(
    (list: A[]) => {
      const restored = new Set(list.filter((row) => savedIds.has(row.id)).map((row) => row.id))
      if (restored.size > 0) {
        setRemoved((prev) => new Set([...prev].filter((id) => !restored.has(id))))
      }
      setAdditions((prev) => {
        const present = new Set(prev.map((row) => row.id))
        const next = [...prev]
        for (const row of list) {
          if (savedIds.has(row.id) || present.has(row.id)) continue
          present.add(row.id)
          next.push(row)
        }
        return next
      })
    },
    [savedIds],
  )

  const removeRows = useCallback(
    (ids: string[]) => {
      const targets = new Set(ids)
      setAdditions((prev) => prev.filter((row) => !targets.has(row.id)))
      setRemoved((prev) => new Set([...prev, ...ids.filter((id) => savedIds.has(id))]))
    },
    [savedIds],
  )

  const cancel = useCallback(() => {
    setStagedField(undefined)
    setAdditions([])
    setRemoved(NO_IDS)
  }, [])

  const save = useCallback(() => {
    setSaving(true)
    send({ field, additions, removed: [...removed] }).then(
      (view) => {
        setSaving(false)
        cancel()
        onSaved(view)
      },
      (err: unknown) => {
        setSaving(false)
        report(err)
      },
    )
  }, [send, field, additions, removed, cancel, onSaved, report])

  return { field, rows, dirty, saving, setField, addRows, removeRows, cancel, save }
}
