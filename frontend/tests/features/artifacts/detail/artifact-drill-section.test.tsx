/**
 * ArtifactDrillSection (coverage for detail/artifact-drill-section.tsx).
 *
 * Failure/Reports render a flat row list (no toggle); Logs/Files render the
 * tree with a Tree | Flat SegmentedControl that owns its own mode state.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const fileRowSpy = vi.hoisted(() => vi.fn())

vi.mock('@/components/shared/file-row', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/shared/file-row')>()
  const { createElement } = await import('react')
  const Actual = actual.FileRow
  return {
    ...actual,
    FileRow: (props: Parameters<typeof Actual>[0]) => {
      fileRowSpy(props)
      return createElement(Actual, props)
    },
  }
})

import { ArtifactDrillSection } from '@/features/artifacts/detail/artifact-drill-section'
import type { ArtifactMeta } from '@/features/artifacts/api/types'

function artifact(path: string, extra: Partial<ArtifactMeta> = {}): ArtifactMeta {
  return {
    id: `dir-1/${path}`,
    execution_id: 'exec-1',
    name: path.split('/').pop() ?? path,
    path,
    size_bytes: 12,
    content_type: 'text/plain',
    compression: null,
    created_at: '2026-06-09T12:00:00Z',
    ...extra,
  }
}

const HANDLERS = () => ({ onDownload: vi.fn(), onDelete: vi.fn() })

describe('ArtifactDrillSection - flat list (no tree)', () => {
  it('renders the title and a row per artifact, with no Tree/Flat toggle', () => {
    render(
      <ArtifactDrillSection
        title="Reports"
        artifacts={[artifact('report.json')]}
        withTree={false}
        showRemoved={false}
        {...HANDLERS()}
      />,
    )

    expect(screen.getByText('Reports')).toBeInTheDocument()
    expect(screen.getByText('report.json')).toBeInTheDocument()
    expect(screen.queryByText('Tree')).not.toBeInTheDocument()
    expect(screen.queryByText('Flat')).not.toBeInTheDocument()
  })

  it('forwards a row action to the supplied handler', async () => {
    const user = userEvent.setup()
    const handlers = HANDLERS()
    render(
      <ArtifactDrillSection
        title="Reports"
        artifacts={[artifact('report.json')]}
        withTree={false}
        showRemoved={false}
        {...handlers}
      />,
    )

    await user.click(screen.getByRole('button', { name: /download/i }))

    expect(handlers.onDownload).toHaveBeenCalled()
  })

  it('deletes the artifact of the row its Delete is on', async () => {
    const user = userEvent.setup()
    const handlers = HANDLERS()
    const [json, html] = [artifact('report.json'), artifact('report.html')]
    render(
      <ArtifactDrillSection title="Reports" artifacts={[json, html]} withTree={false} showRemoved={false} {...handlers} />,
    )

    await user.click(screen.getByRole('button', { name: 'Delete report.html' }))

    expect(handlers.onDelete).toHaveBeenCalledExactlyOnceWith(html)
    expect(handlers.onDownload).not.toHaveBeenCalled()
  })

  it('renders a removed artifact as a muted audit row', () => {
    render(
      <ArtifactDrillSection
        title="Reports"
        artifacts={[artifact('report.json', { removed_at: '2026-06-09T13:00:00Z', removed_by: 'wparker' })]}
        withTree={false}
        showRemoved
        {...HANDLERS()}
      />,
    )

    expect(screen.getByText(/removed/i)).toBeInTheDocument()
  })
})

describe('ArtifactDrillSection - count badge', () => {
  it('shows a file count badge on a default section', () => {
    render(
      <ArtifactDrillSection
        title="Reports"
        artifacts={[artifact('report.json'), artifact('report.html')]}
        withTree={false}
        showRemoved={false}
        {...HANDLERS()}
      />,
    )

    expect(screen.getByText('2 files')).toBeInTheDocument()
  })

  it('shows a failures badge on the failure variant', () => {
    render(
      <ArtifactDrillSection
        title="Failure summary"
        artifacts={[artifact('error.json')]}
        withTree={false}
        showRemoved={false}
        variant="failure"
        failureCount={3}
        {...HANDLERS()}
      />,
    )

    expect(screen.getByText('3 failures')).toBeInTheDocument()
  })
})

describe('ArtifactDrillSection - row descriptions', () => {
  it('renders the known-file description as a subtitle', () => {
    render(
      <ArtifactDrillSection
        title="Reports"
        artifacts={[artifact('report.json')]}
        withTree={false}
        showRemoved={false}
        {...HANDLERS()}
      />,
    )

    expect(screen.getByText('Canonical report model')).toBeInTheDocument()
  })
})

describe('ArtifactDrillSection - entity (Logs) tree', () => {
  it('unwraps the logs/ prefix into a suite > test entity tree', () => {
    render(
      <ArtifactDrillSection
        title="Logs"
        artifacts={[artifact('logs/smoke/login.log')]}
        withTree
        entityTree
        showRemoved={false}
        {...HANDLERS()}
      />,
    )

    expect(screen.getByText('smoke')).toBeInTheDocument()
    expect(screen.getByText('login.log')).toBeInTheDocument()
  })
})

describe('ArtifactDrillSection - tree with view toggle', () => {
  function renderTree() {
    const handlers = HANDLERS()
    render(
      <ArtifactDrillSection
        title="Logs"
        artifacts={[artifact('logs/smoke/login.log')]}
        withTree
        entityTree
        showRemoved={false}
        {...handlers}
      />,
    )
    return handlers
  }

  it('shows a Tree | Flat toggle and renders Logs as the tree by default', () => {
    renderTree()

    expect(screen.getByText('Tree')).toBeInTheDocument()
    expect(screen.getByText('Flat')).toBeInTheDocument()
    // the 'smoke' directory disclosure is expanded by default
    expect(screen.getByRole('button', { name: /collapse smoke/i })).toBeInTheDocument()
    expect(screen.getByText('login.log')).toBeInTheDocument()
  })

  it('renders Files flat by default and switches to the tree (REQ-5.2.1.41)', async () => {
    const user = userEvent.setup()
    render(
      <ArtifactDrillSection
        title="Files"
        artifacts={[artifact('downloads/data.csv')]}
        withTree
        showRemoved={false}
        {...HANDLERS()}
      />,
    )
    const view = within(screen.getByRole('group', { name: 'Files view' }))
    expect(screen.getByText('data.csv')).toBeInTheDocument()

    expect(view.getByRole('button', { name: 'Flat' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('button', { name: /collapse downloads/i })).not.toBeInTheDocument()

    await user.click(view.getByRole('button', { name: 'Tree' }))
    expect(screen.getByRole('button', { name: /collapse downloads/i })).toBeInTheDocument()
  })

  it('switches Logs to flat mode (no disclosures) and back to tree', async () => {
    const user = userEvent.setup()
    renderTree()

    await user.click(screen.getByText('Flat'))
    expect(screen.queryByRole('button', { name: /collapse smoke/i })).not.toBeInTheDocument()
    expect(screen.getByText('login.log')).toBeInTheDocument()

    await user.click(screen.getByText('Tree'))
    expect(screen.getByRole('button', { name: /collapse smoke/i })).toBeInTheDocument()
  })

  it('collapses and expands the whole section via the title disclosure', async () => {
    const user = userEvent.setup()
    renderTree()

    expect(screen.getByText('login.log')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /logs/i }))
    expect(screen.queryByText('login.log')).not.toBeInTheDocument()
    expect(screen.queryByText('Tree')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /logs/i }))
    expect(screen.getByText('login.log')).toBeInTheDocument()
  })
})

describe('ArtifactDrillSection - Tree | Flat segmented control', () => {
  function renderTree() {
    render(
      <ArtifactDrillSection
        title="Logs"
        artifacts={[artifact('logs/smoke/login.log')]}
        withTree
        entityTree
        showRemoved={false}
        {...HANDLERS()}
      />,
    )
  }

  it('renders the toggle as a labeled group of aria-pressed buttons', () => {
    renderTree()

    const group = screen.getByRole('group')
    expect(group.getAttribute('aria-label')).toBeTruthy()
    expect(within(group).getByRole('button', { name: 'Tree' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(within(group).getByRole('button', { name: 'Flat' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('drops the private toolbar toggle', () => {
    renderTree()

    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument()
  })

  it('moves the pressed state to the option that was clicked', async () => {
    const user = userEvent.setup()
    renderTree()

    await user.click(screen.getByRole('button', { name: 'Flat' }))

    const group = screen.getByRole('group')
    expect(within(group).getByRole('button', { name: 'Flat' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(within(group).getByRole('button', { name: 'Tree' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(screen.queryByRole('button', { name: /collapse smoke/i })).not.toBeInTheDocument()
  })
})

describe('ArtifactDrillSection - copy path on the flat rows', () => {
  beforeEach(() => {
    fileRowSpy.mockClear()
  })

  it('gives each row the artifact reference of its path', () => {
    render(
      <ArtifactDrillSection
        title="Reports"
        artifacts={[artifact('report.json')]}
        withTree={false}
        showRemoved={false}
        {...HANDLERS()}
      />,
    )

    expect(fileRowSpy).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'report.json', copyPath: 'artifact://report.json' }),
    )
  })

  it('renders Copy path before Download on the row', () => {
    render(
      <ArtifactDrillSection
        title="Reports"
        artifacts={[artifact('report.json')]}
        withTree={false}
        showRemoved={false}
        {...HANDLERS()}
      />,
    )

    const copy = screen.getByRole('button', { name: 'Copy path of report.json' })
    const download = screen.getByRole('button', { name: 'Download report.json' })

    expect(copy).toHaveAttribute('data-testid', 'copy-path-button')
    expect(
      Boolean(copy.compareDocumentPosition(download) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true)
  })
})

describe('ArtifactDrillSection - kept for the browser session (REQ-5.2.1.50)', () => {
  type SectionProps = React.ComponentProps<typeof ArtifactDrillSection>

  const inRun = (path: string, run: string) =>
    artifact(path, { id: `${run}/${path}`, execution_id: run })

  const SECTIONS: Record<string, (run: string) => Partial<SectionProps>> = {
    'Failure summary': (run) => ({
      artifacts: [inRun('error.json', run)],
      withTree: false,
      variant: 'failure',
      failureCount: 1,
    }),
    Reports: (run) => ({ artifacts: [inRun('report.json', run)], withTree: false }),
    Logs: (run) => ({
      artifacts: [inRun('logs/smoke/login.log', run), inRun('logs/nightly/boot.log', run)],
      withTree: true,
      entityTree: true,
    }),
    Files: (run) => ({
      artifacts: [inRun('downloads/data.csv', run), inRun('exports/rows.csv', run)],
      withTree: true,
    }),
  }

  /** Opens a section of one run's Artifact page, in this tab. */
  function open(title: string, run = 'run-1') {
    cleanup()
    render(
      <ArtifactDrillSection
        title={title}
        artifacts={[]}
        withTree={false}
        showRemoved={false}
        {...SECTIONS[title](run)}
        {...HANDLERS()}
      />,
    )
  }

  const header = (title: string) => screen.getByRole('button', { name: title })
  const viewButton = (title: string, view: 'Tree' | 'Flat') =>
    within(screen.getByRole('group', { name: `${title} view` })).getByRole('button', { name: view })

  it.each(Object.keys(SECTIONS))('%s comes back closed, for itself only and in every run', async (title) => {
    const user = userEvent.setup()
    open(title)
    expect(header(title)).toHaveAttribute('aria-expanded', 'true')
    await user.click(header(title))
    expect(header(title)).toHaveAttribute('aria-expanded', 'false')

    open(title, 'run-2')
    expect(header(title)).toHaveAttribute('aria-expanded', 'false')
    for (const other of Object.keys(SECTIONS).filter((name) => name !== title)) {
      open(other)
      expect(header(other)).toHaveAttribute('aria-expanded', 'true')
    }
  })

  it('the Logs view and the Files view come back, each on its own', async () => {
    const user = userEvent.setup()
    open('Logs')
    expect(viewButton('Logs', 'Tree')).toHaveAttribute('aria-pressed', 'true')
    await user.click(viewButton('Logs', 'Flat'))
    open('Logs', 'run-2')
    expect(viewButton('Logs', 'Flat')).toHaveAttribute('aria-pressed', 'true')

    open('Files')
    await user.click(viewButton('Files', 'Tree'))
    open('Files', 'run-2')
    expect(viewButton('Files', 'Tree')).toHaveAttribute('aria-pressed', 'true')
    open('Logs')
    expect(viewButton('Logs', 'Flat')).toHaveAttribute('aria-pressed', 'true')
  })

  it.each([
    ['Logs', 'smoke', 'nightly'],
    ['Files', 'downloads', 'exports'],
  ])('a folder of %s comes back closed in its own run only', async (title, folder, other) => {
    const user = userEvent.setup()
    open(title)
    await user.click(viewButton(title, 'Tree'))
    await user.click(screen.getByRole('button', { name: `Collapse ${folder}` }))
    expect(screen.getByRole('button', { name: `Expand ${folder}` })).toBeInTheDocument()

    open(title)
    await user.click(viewButton(title, 'Tree'))
    expect(screen.getByRole('button', { name: `Expand ${folder}` })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: `Collapse ${other}` })).toBeInTheDocument()

    open(title, 'run-2')
    await user.click(viewButton(title, 'Tree'))
    expect(screen.getByRole('button', { name: `Collapse ${folder}` })).toBeInTheDocument()
  })
})
