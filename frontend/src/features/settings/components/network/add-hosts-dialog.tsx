/**
 * Add Hosts dialog (NET-4): reads host keys from a host or from pasted lines, marks them
 * against the page's staged hosts and hands the checked ones to the page; it writes nothing.
 */

import { useEffect, useId, useMemo, useRef, useState, type SubmitEvent } from 'react'
import type { RowSelectionState } from '@tanstack/react-table'
import { EditorView } from '@codemirror/view'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EditDialog } from '@/components/ui/edit-dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  SegmentedControl,
  type SegmentedControlOption,
} from '@/components/shared/segmented-control'
import { FillCodeMirror } from '@/components/shared/variable-bodies/fill-code-mirror'
import { createPlainTextEditorExtensions } from '@/lib/codemirror/plain-text-editor'
import { cn } from '@/lib/utils'
import { toFailureDetail } from '@/lib/failure-detail'
import { acceptsNumericInput, compareNumbers, numberTextProblem } from '@/lib/number-rule'
import { numberBoundError } from '@/features/workbench/lib/validation/number-bounds'
import {
  HostKeyPreviewTable,
  type HostKeyMarker,
  type HostKeyPreviewRow,
} from '@/features/settings/components/network/host-key-preview-table'
import {
  useDebouncedParse,
  type DebouncedParse,
} from '@/features/settings/container/use-debounced-parse'
import {
  detectHostKeys,
  parseHostLines,
  type DetectedHostKey,
  type HostKeyType,
  type HostLinesParse,
  type NewTrustedHostEntry,
  type StagedTrustedHost,
} from '@/features/settings/api/ssh-hosts'

type AddMode = 'detect' | 'paste'

const MODE_OPTIONS: readonly SegmentedControlOption<AddMode>[] = [
  { value: 'detect', label: 'Detect from host' },
  { value: 'paste', label: 'Paste lines' },
]

const DEFAULT_PORT = '22'
const MAX_PORT = 65535
const PORT_RULE = { negative: false } as const
const PORT_BOUNDS = { name: 'port', label: 'Port', minimum: 1, maximum: MAX_PORT }
const NO_EXPRESSIONS: ReadonlySet<string> = new Set()
const DETECT_HINT = 'Enter the host and port, then click Detect to read its keys.'
// Detect and its running Cancel share one width so the row does not shift (NET-4).
const DETECT_WIDTH = 'w-[104px]'
// Host and Port read as grayed out while Detect runs.
const DETECT_INPUT = 'disabled:cursor-not-allowed disabled:opacity-50'

const NO_ROWS: HostKeyPreviewRow[] = []
const NO_LINES: string[] = []

// The extensions draw the line numbers; the basic setup adds no second gutter, completion or auto-closed brackets.
const PASTE_EXTENSIONS = [
  ...createPlainTextEditorExtensions({ valueColor: false }),
  EditorView.contentAttributes.of({ 'aria-label': 'Host key lines' }),
]
const PASTE_SETUP = {
  lineNumbers: false,
  foldGutter: false,
  highlightActiveLine: false,
  highlightActiveLineGutter: false,
  autocompletion: false,
  closeBrackets: false,
  bracketMatching: false,
}

interface DetectTarget {
  host: string
  port: number
}

type DetectState =
  | { status: 'idle' }
  | { status: 'running'; target: DetectTarget; controller: AbortController }
  | { status: 'failed'; error: string }
  | { status: 'done'; keys: DetectedHostKey[] }

const DETECT_IDLE: DetectState = { status: 'idle' }

type PreviewDraft = Omit<HostKeyPreviewRow, 'marker'>

/** Fingerprints known per host name, port and key type. */
type KnownKeys = Map<string, Set<string>>

function portProblem(text: string): string | null {
  return numberBoundError(PORT_BOUNDS, { port: text }, [], NO_EXPRESSIONS)
}

function parsePort(text: string): number | null {
  if (numberTextProblem(text, 'integer') !== null) return null
  return compareNumbers(text, 1) >= 0 && compareNumbers(text, MAX_PORT) <= 0 ? Number(text) : null
}

function slotOf(name: string, port: number, keyType: HostKeyType): string {
  return `${name}\n${port}\n${keyType}`
}

function remember(known: KnownKeys, slot: string, fingerprint: string): void {
  const prints = known.get(slot)
  if (prints) prints.add(fingerprint)
  else known.set(slot, new Set([fingerprint]))
}

function knownKeysOf(hosts: StagedTrustedHost[]): KnownKeys {
  const known: KnownKeys = new Map()
  for (const host of hosts) remember(known, slotOf(host.host, host.port, host.key_type), host.fingerprint)
  return known
}

function markerFor(draft: PreviewDraft, known: KnownKeys): HostKeyMarker {
  let everyNameTrusted = true
  for (const name of draft.hostNames) {
    const prints = known.get(slotOf(name, draft.port, draft.keyType))
    if (prints === undefined) {
      everyNameTrusted = false
    } else if (prints.size > 1 || !prints.has(draft.fingerprint)) {
      return 'key-changed'
    }
  }
  return everyNameTrusted ? 'already-trusted' : 'none'
}

/** Marks each row against the staged hosts and the rows above it; an earlier row wins. */
function markRows(drafts: PreviewDraft[], stagedHosts: StagedTrustedHost[]): HostKeyPreviewRow[] {
  const known = knownKeysOf(stagedHosts)
  return drafts.map((draft) => {
    const marker = markerFor(draft, known)
    for (const name of draft.hostNames) {
      remember(known, slotOf(name, draft.port, draft.keyType), draft.fingerprint)
    }
    return { ...draft, marker }
  })
}

function detectedDrafts(keys: DetectedHostKey[]): PreviewDraft[] {
  return keys.map((key, index) => ({
    id: `detected-${index + 1}`,
    hostNames: [key.host],
    port: key.port,
    keyType: key.key_type,
    key: key.key,
    fingerprint: key.fingerprint,
  }))
}

function pastedDrafts(parse: HostLinesParse): PreviewDraft[] {
  return parse.entries.map((entry, index) => ({
    id: `pasted-${index + 1}`,
    hostNames: entry.host_names,
    port: entry.port,
    keyType: entry.key_type,
    key: entry.key,
    fingerprint: entry.fingerprint,
  }))
}

function defaultSelection(rows: HostKeyPreviewRow[]): RowSelectionState {
  return Object.fromEntries(rows.filter((row) => row.marker === 'none').map((row) => [row.id, true]))
}

function isChecked(row: HostKeyPreviewRow, selected: RowSelectionState): boolean {
  return row.marker === 'none' && selected[row.id] === true
}

/** One entry per name of each checked row, leaving out names already trusted with that key. */
function entriesFor(
  rows: HostKeyPreviewRow[],
  selected: RowSelectionState,
  stagedHosts: StagedTrustedHost[],
): NewTrustedHostEntry[] {
  const known = knownKeysOf(stagedHosts)
  const entries: NewTrustedHostEntry[] = []
  for (const row of rows.filter((candidate) => isChecked(candidate, selected))) {
    for (const name of row.hostNames) {
      const slot = slotOf(name, row.port, row.keyType)
      if (known.get(slot)?.has(row.fingerprint)) continue
      remember(known, slot, row.fingerprint)
      entries.push({ host: name, port: row.port, key_type: row.keyType, key: row.key, fingerprint: row.fingerprint })
    }
  }
  return entries
}

function pasteErrorLines(parse: DebouncedParse<HostLinesParse>): string[] {
  if (parse.error !== undefined) return [parse.error]
  return parse.result?.errors.map((error) => `Line ${error.line}: ${error.message}`) ?? NO_LINES
}

/** The checked rows of one result: its default until the admin changes them, reset by a new result. */
function useResultSelection(
  source: object | undefined,
  rows: HostKeyPreviewRow[],
): [RowSelectionState, (next: RowSelectionState) => void] {
  const [changed, setChanged] = useState<{ source: object; selected: RowSelectionState } | null>(null)
  const initial = useMemo(() => defaultSelection(rows), [rows])
  const selected = source !== undefined && changed?.source === source ? changed.selected : initial
  const onChange = (next: RowSelectionState) => {
    if (source !== undefined) setChanged({ source, selected: next })
  }
  return [selected, onChange]
}

interface DetectFieldsProps {
  host: string
  port: string
  /** The read in progress while Detect runs, else null. */
  running: RunningDetect | null
  /** True until the first Detect answer or failure, and again after Cancel. */
  idle: boolean
  /** Null while Detect cannot run. */
  target: DetectTarget | null
  onHostChange: (host: string) => void
  onPortChange: (port: string) => void
  onDetect: (target: DetectTarget) => void
}

interface RunningDetect {
  target: DetectTarget
  /** Stops the read and returns to the start, with no error. */
  cancel: () => void
}

/** The line under Host and Port (NET-4): the running status, the port message or the hint before Detect. */
function detectLine(running: DetectTarget | null, portMessage: string | null, idle: boolean) {
  if (running) {
    return { text: `Reading keys from ${running.host}:${running.port}. This stops after 10 seconds.`, error: false }
  }
  if (portMessage !== null) return { text: portMessage, error: true }
  return idle ? { text: DETECT_HINT, error: false } : null
}

function DetectFields({
  host,
  port,
  running,
  idle,
  target,
  onHostChange,
  onPortChange,
  onDetect,
}: Readonly<DetectFieldsProps>) {
  const id = useId()
  const hostId = `${id}-host`
  const portId = `${id}-port`
  const lineId = `${id}-line`
  const busy = running !== null
  const portMessage = portProblem(port)
  const line = detectLine(running?.target ?? null, portMessage, idle)

  const hostRef = useRef<HTMLInputElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const focusCancelOnRun = useRef(false)
  const cancelHasFocus = useRef(false)

  // Focus follows the Detect and Cancel swap: to Cancel on start, back to Host on end.
  useEffect(() => {
    if (busy) {
      if (focusCancelOnRun.current) cancelRef.current?.focus()
      focusCancelOnRun.current = false
    } else if (cancelHasFocus.current) {
      cancelHasFocus.current = false
      hostRef.current?.focus()
    }
  }, [busy])

  // Enter in Host or Port submits through the Detect button. Without a target the button is
  // disabled and Cancel is no submit button, so the browser submits nothing and no handler is set.
  const handleSubmit = target
    ? (event: SubmitEvent<HTMLFormElement>) => {
        event.preventDefault()
        focusCancelOnRun.current = event.currentTarget.contains(document.activeElement)
        onDetect(target)
      }
    : undefined

  return (
    <form
      onSubmit={handleSubmit}
      className="grid grid-cols-[minmax(0,1fr)_96px_max-content] items-center gap-x-3"
    >
      {/* Row spacing comes from margins, not a row gap, so the always-shown empty line takes no space. */}
      <Label htmlFor={hostId} className="mb-2">
        Host
      </Label>
      <Label htmlFor={portId} className="mb-2">
        Port
      </Label>
      <span aria-hidden="true" />
      <Input
        ref={hostRef}
        id={hostId}
        name="host"
        value={host}
        disabled={busy}
        className={DETECT_INPUT}
        autoFocus
        autoComplete="off"
        spellCheck={false}
        aria-describedby={line && !line.error ? lineId : undefined}
        onChange={(event) => onHostChange(event.target.value)}
      />
      <Input
        id={portId}
        name="port"
        value={port}
        disabled={busy}
        className={DETECT_INPUT}
        error={portMessage !== null}
        inputMode="numeric"
        autoComplete="off"
        aria-describedby={line ? lineId : undefined}
        onChange={(event) => {
          if (acceptsNumericInput(event.target.value, 'integer', PORT_RULE)) onPortChange(event.target.value)
        }}
      />
      {/* Separate keys: a reused element would turn submit inside the Cancel click and run Detect again. */}
      {running ? (
        <Button
          ref={cancelRef}
          key="cancel"
          type="button"
          variant="secondary"
          aria-busy="true"
          className={DETECT_WIDTH}
          onFocus={() => {
            cancelHasFocus.current = true
          }}
          onBlur={(event) => {
            // A blur with no new target is the button leaving the page, not focus moving on.
            if (event.relatedTarget !== null) cancelHasFocus.current = false
          }}
          onClick={() => {
            cancelHasFocus.current = true
            running.cancel()
          }}
        >
          <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          Cancel
        </Button>
      ) : (
        <Button key="detect" type="submit" variant="secondary" disabled={target === null} className={DETECT_WIDTH}>
          Detect
        </Button>
      )}
      {/* Never display:none: a live region that leaves the accessibility tree is not announced when it comes back. */}
      <p
        id={lineId}
        aria-live="polite"
        className={cn(
          'col-span-full mt-2 empty:mt-0',
          line?.error ? 'justify-self-end whitespace-nowrap text-sm text-error' : 'text-xs text-muted-foreground',
        )}
      >
        {line?.text}
      </p>
    </form>
  )
}

/** What the dialog shows and adds for the visible mode. */
interface ModeView {
  rows: HostKeyPreviewRow[]
  selected: RowSelectionState
  onSelectedChange: (next: RowSelectionState) => void
  /** False while a request runs or before any result. */
  ready: boolean
  errorLines: string[]
}

function useDetectMode(stagedHosts: StagedTrustedHost[]) {
  const [host, setHost] = useState('')
  const [port, setPort] = useState(DEFAULT_PORT)
  const [detect, setDetect] = useState<DetectState>(DETECT_IDLE)

  const keys = detect.status === 'done' ? detect.keys : undefined
  const rows = useMemo(
    () => (keys ? markRows(detectedDrafts(keys), stagedHosts) : NO_ROWS),
    [keys, stagedHosts],
  )
  const [selected, onSelectedChange] = useResultSelection(keys, rows)

  const portNumber = parsePort(port)
  const target =
    detect.status !== 'running' && host.trim() !== '' && portNumber !== null ? { host: host.trim(), port: portNumber } : null

  const run = (next: DetectTarget) => {
    const controller = new AbortController()
    setDetect({ status: 'running', target: next, controller })
    detectHostKeys(next.host, next.port, controller.signal).then(
      (found) => {
        if (!controller.signal.aborted) setDetect({ status: 'done', keys: found })
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setDetect({ status: 'failed', error: toFailureDetail(error).message })
      },
    )
  }

  const running: RunningDetect | null =
    detect.status === 'running'
      ? {
          target: detect.target,
          cancel: () => {
            detect.controller.abort()
            setDetect(DETECT_IDLE)
          },
        }
      : null

  // Editing the host or port drops the previous answer.
  const changeHost = (next: string) => {
    setHost(next)
    setDetect(DETECT_IDLE)
  }
  const changePort = (next: string) => {
    setPort(next)
    setDetect(DETECT_IDLE)
  }

  const view: ModeView = {
    rows,
    selected,
    onSelectedChange,
    ready: detect.status === 'done',
    errorLines: detect.status === 'failed' ? [detect.error] : NO_LINES,
  }
  const idle = detect.status === 'idle'
  return { host, port, running, idle, target, run, changeHost, changePort, view }
}

function usePasteMode(stagedHosts: StagedTrustedHost[]) {
  const [text, setText] = useState('')
  const parse = useDebouncedParse(text, parseHostLines)

  const result = parse.result
  const rows = useMemo(
    () => (result ? markRows(pastedDrafts(result), stagedHosts) : NO_ROWS),
    [result, stagedHosts],
  )
  const [selected, onSelectedChange] = useResultSelection(result, rows)

  const view: ModeView = {
    rows,
    selected,
    onSelectedChange,
    ready: parse.status === 'done',
    errorLines: pasteErrorLines(parse),
  }
  return { text, setText, view }
}

export interface AddHostsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The page's staged table: rows are marked against it. */
  stagedHosts: StagedTrustedHost[]
  onAdd: (entries: NewTrustedHostEntry[]) => void
}

function AddHostsSession({ open, onOpenChange, stagedHosts, onAdd }: Readonly<AddHostsDialogProps>) {
  const [mode, setMode] = useState<AddMode>('detect')
  const detect = useDetectMode(stagedHosts)
  const paste = usePasteMode(stagedHosts)

  // Each mode keeps its own input and result; only the visible one shows and counts for Add.
  const inDetect = mode === 'detect'
  const view = inDetect ? detect.view : paste.view
  const canAdd = view.ready && view.rows.some((row) => isChecked(row, view.selected))

  const handleAdd = () => {
    onAdd(entriesFor(view.rows, view.selected, stagedHosts))
    return Promise.resolve()
  }

  return (
    <EditDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add Hosts"
      isDirty={false}
      closeOnEscape
      saveLabel="Add"
      saveDisabled={!canAdd}
      onSave={handleAdd}
      className="max-w-2xl"
    >
      <div className="flex flex-col gap-4">
        <SegmentedControl
          options={MODE_OPTIONS}
          value={mode}
          onChange={setMode}
          aria-label="Add hosts by"
          className="w-fit"
        />
        {inDetect ? (
          <DetectFields
            host={detect.host}
            port={detect.port}
            running={detect.running}
            idle={detect.idle}
            target={detect.target}
            onHostChange={detect.changeHost}
            onPortChange={detect.changePort}
            onDetect={detect.run}
          />
        ) : (
          <div className="relative h-44 overflow-hidden rounded-md border">
            <FillCodeMirror
              value={paste.text}
              onChange={paste.setText}
              extensions={PASTE_EXTENSIONS}
              basicSetup={PASTE_SETUP}
              autoFocus
            />
          </div>
        )}
        {view.rows.length > 0 && (
          <div className="flex max-h-60 flex-col">
            <HostKeyPreviewTable
              key={mode}
              rows={view.rows}
              showHost={!inDetect}
              selected={view.selected}
              onSelectedChange={view.onSelectedChange}
            />
          </div>
        )}
        {/* The negative margin cancels the column gap while the region is empty. */}
        <div
          aria-live="polite"
          className={view.errorLines.length > 0 ? '-mt-2 flex flex-col gap-1' : '-mt-4'}
        >
          {view.errorLines.map((line) => (
            <p key={line} className="text-sm text-error">
              {line}
            </p>
          ))}
        </div>
      </div>
    </EditDialog>
  )
}

export function AddHostsDialog(props: Readonly<AddHostsDialogProps>) {
  // Each opening starts a new session, so the dialog opens fresh in Detect from host.
  const [session, setSession] = useState(0)
  const [lastOpen, setLastOpen] = useState(props.open)
  if (props.open !== lastOpen) {
    setLastOpen(props.open)
    if (props.open) setSession((count) => count + 1)
  }
  return <AddHostsSession key={session} {...props} />
}
