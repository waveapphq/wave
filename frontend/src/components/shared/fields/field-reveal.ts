import { createContext, use, useCallback, useEffect, useId, useMemo, useState } from 'react'
import { afterPress } from '@/lib/after-press'

/** What a sheet or modal tells its fields about the error rule (FIELDERR-1, FIELDERR-3). */
export interface FieldRevealValue {
  /** Save was pressed while problems were hidden: every field shows its error. */
  revealed: boolean
  /** A field says whether it shows an error, so Save is held while one shows. */
  report: (key: string, shown: boolean) => void
}

function reportNothing(): void {
  // A field outside a sheet has no Save to hold.
}

const OUTSIDE_SHEET: FieldRevealValue = { revealed: false, report: reportNothing }

export const FieldRevealContext = createContext<FieldRevealValue>(OUTSIDE_SHEET)

const NO_KEYS: ReadonlySet<string> = new Set()

/** The keys of the fields that say they show an error now. */
function useShownKeys() {
  const [shownKeys, setShownKeys] = useState<ReadonlySet<string>>(NO_KEYS)
  const track = useCallback((key: string, shown: boolean) => {
    setShownKeys((prev) => {
      if (prev.has(key) === shown) return prev
      const next = new Set(prev)
      if (shown) next.add(key)
      else next.delete(key)
      return next
    })
  }, [])
  return { anyShown: shownKeys.size > 0, track }
}

/** The sheet side of the error rule: whether an error shows, and the Save that reveals the hidden ones. */
export function useFieldRevealScope(formValid: boolean) {
  const [revealed, setRevealed] = useState(false)
  const { anyShown, track: report } = useShownKeys()
  // Once every problem is fixed, a field added later is quiet again until left or Save.
  if (revealed && formValid) setRevealed(false)

  const value = useMemo<FieldRevealValue>(() => ({ revealed, report }), [revealed, report])
  const reveal = useCallback(() => setRevealed(true), [])

  return {
    value,
    /** An error shows on a field, or a Save showed the hidden ones: Save is held with the note. */
    errorShown: anyShown || (revealed && !formValid),
    reveal,
  }
}

/** A part of a sheet, such as a branch card, marked while a field inside it shows an error or Save revealed the hidden ones. */
export function useFieldRevealPart() {
  const { revealed, report: reportUp } = use(FieldRevealContext)
  const { anyShown, track } = useShownKeys()
  const report = useCallback(
    (key: string, shown: boolean) => {
      track(key, shown)
      reportUp(key, shown)
    },
    [track, reportUp],
  )
  const value = useMemo<FieldRevealValue>(() => ({ revealed, report }), [revealed, report])
  return { value, marked: revealed || anyShown }
}

/** One field of a list, by a key that stays with it: its error, and whether that error waits for a leave. */
export interface ListedFieldError {
  key: string
  error: string | null
  waitsForLeave: boolean
}

/** The errors a list shows now: an empty-kind error waits for a leave or Save, any other shows at once. */
export function useShownErrors(fields: readonly ListedFieldError[]) {
  const { revealed, report } = use(FieldRevealContext)
  const reportKey = useId()
  const [left, setLeft] = useState<ReadonlySet<string>>(NO_KEYS)
  const latched = fields.filter(
    (field) => field.error !== null && !left.has(field.key) && (revealed || !field.waitsForLeave),
  )
  if (latched.length > 0) setLeft(new Set([...left, ...latched.map((field) => field.key)]))
  const shown = new Map<string, string>()
  for (const field of fields) {
    if (field.error !== null && (left.has(field.key) || revealed || !field.waitsForLeave)) {
      shown.set(field.key, field.error)
    }
  }
  const anyShown = shown.size > 0

  useEffect(() => {
    report(reportKey, anyShown)
  }, [reportKey, anyShown, report])
  useEffect(() => () => report(reportKey, false), [reportKey, report])

  // A leave by a press elsewhere shows its error after that press clicked, so the click keeps its target (FIELDERR-2).
  const leave = useCallback(
    (key: string) =>
      afterPress(() => setLeft((prev) => (prev.has(key) ? prev : new Set([...prev, key])))),
    [],
  )
  return { shown, leave }
}

const ONE_FIELD = 'field'

/** The error one field shows now, by the same rule as `useShownErrors`. */
export function useShownError(error: string | null, waitsForLeave: boolean) {
  const { shown, leave } = useShownErrors([{ key: ONE_FIELD, error, waitsForLeave }])
  const onLeave = useCallback(() => leave(ONE_FIELD), [leave])
  return { shown: shown.get(ONE_FIELD) ?? null, onLeave }
}
