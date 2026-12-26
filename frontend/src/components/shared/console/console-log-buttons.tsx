/** Copy logs and Download logs of a console header (REQ-3.4.2.7). */

import { use, useState, type ReactNode } from 'react'
import { CopyButton } from '@/components/shared/copy-button'
import { ConsoleDownloadButton, HEADER_BUTTON_CLASS } from '@/components/shared/console/console-download-button'
import { ToastContext } from '@/components/ui/toast'
import { toFailureDetail } from '@/lib/failure-detail'
import { countText } from '@/lib/pluralize'
import type { LogCounts } from '@/types/console'

type LineCounts = Pick<LogCounts, 'all' | 'visible'>

/** What a console offers to do with its log. */
export interface ConsoleLogActions {
  /** The newest unbroken lines the browser holds under the filter. */
  copy: () => { text: string; count: number }
  /** Every line there is, loaded or not. */
  readCounts: () => Promise<LineCounts>
  /** The filter hides some of the lines that were written. */
  filtered: boolean
  download: (part: 'all' | 'visible') => Promise<void>
}

/** What the last copy took, once the number of lines there are is known. */
interface CopiedNote {
  text: string
  partial: boolean
}

function copiedNote(copied: number, visible: number): CopiedNote {
  if (copied >= visible) return { text: `Copied ${countText(copied, 'line')}`, partial: false }
  return {
    text: `Copied the last ${copied.toLocaleString('en-US')} of ${countText(visible, 'line')}`,
    partial: true,
  }
}

export function ConsoleLogButtons({ actions, disabled }: Readonly<{ actions: ConsoleLogActions; disabled: boolean }>): ReactNode {
  const toast = use(ToastContext)
  const [note, setNote] = useState<CopiedNote | null>(null)
  const [counts, setCounts] = useState<LineCounts | null>(null)

  const download = (part: 'all' | 'visible') => {
    actions.download(part).catch((error: unknown) => {
      toast?.error(toFailureDetail(error).message, 'Download Failed')
    })
  }

  const readCounts = () => {
    setCounts(null)
    // The two items work without their counts.
    actions.readCounts().then(setCounts, () => setCounts(null))
  }

  const noteCopied = (count: number) => {
    // Without an answer the note names what was copied, which is known.
    actions.readCounts().then(
      ({ visible }) => setNote(copiedNote(count, visible)),
      () => setNote(copiedNote(count, count)),
    )
  }

  const copy = () => {
    const { text, count } = actions.copy()
    if (count === 0) return null
    setNote(null)
    noteCopied(count)
    return text
  }

  return (
    <>
      <CopyButton
        value={copy}
        ariaLabel="Copy logs"
        size="icon-2xs"
        className={HEADER_BUTTON_CLASS}
        testId="copy-logs-button"
        disabled={disabled}
        announcement={note?.text ?? ''}
        copiedTooltip={
          note?.partial ? (
            <>
              {note.text}{' '}
              <button
                type="button"
                className="ml-1.5 font-medium text-primary hover:underline focus-visible:underline focus-visible:outline-none"
                onClick={() => download('all')}
              >
                Download All
              </button>
            </>
          ) : (
            (note?.text ?? null)
          )
        }
        copiedTooltipLabel={note?.partial ? `${note.text} Download All` : undefined}
      />
      <ConsoleDownloadButton
        filtered={actions.filtered}
        counts={counts}
        disabled={disabled}
        onOpen={readCounts}
        onDownloadAll={() => download('all')}
        onDownloadVisible={() => download('visible')}
      />
    </>
  )
}
