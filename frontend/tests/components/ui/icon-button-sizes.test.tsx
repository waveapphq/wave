/** Icon buttons are drawn at the size they ask for, 32, 28 and 24 px, and each has a name (REQ-5.2.1.6). */

import { describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { DetailHeader } from '@/components/shared/detail-header'
import { EntityRowActions } from '@/components/shared/actions/entity-row-actions'
import { TextSizeStepper } from '@/components/shared/text-size-stepper'
import { MetadataSidebar } from '@/components/shared/metadata-sidebar'
import { SplitButton } from '@/components/shared/split-button'
import { getRegressionSuitesEditColumns } from '@/features/regressions/components/regression-suites-columns'
import { getSuiteTestsEditColumns } from '@/features/suites/components/suite-tests-columns'
import { EnvironmentRowActions } from '@/features/settings/components/environment-row-actions'
import { NetworkRemoveButton } from '@/features/settings/components/network/network-remove-button'
import { ActionButtons } from '@/features/workbench/common/config/assertion-builder/action-buttons'
import { CanvasActionBar } from '@/features/workbench/common/canvas/canvas-action-bar/action-bar'
import { FocusCurrentButton } from '@/features/workbench/common/canvas/canvas-action-bar/focus-current-button'
import { HintPopoverToggle } from '@/features/workbench/common/canvas/chrome/hint-bar-toggle'
import { ConsolePanelHeader } from '@/components/shared/console/console-panel-header'
import { iconButtonSize } from '../../utils/icon-size'
import { renderInRouter } from '../../utils/render-in-router'

const nothing = vi.fn()

const CONSOLE_HEADER = (
  <ConsolePanelHeader
    sessionId={null}
    errorCount={0}
    minLevel="INFO"
    onMinLevelChange={nothing}
    errorFilterActive={false}
    onErrorFilterChange={nothing}
    onClear={nothing}
    logActions={{
      copy: () => ({ text: '', count: 0 }),
      readCounts: async () => ({ all: 0, visible: 0 }),
      filtered: false,
      download: async () => {},
    }}
    onCollapsedChange={nothing}
  />
)
const TEXT_SIZE = <TextSizeStepper value={12} onChange={nothing} />
const RUNNING_TOOLBAR = <CanvasActionBar status="running" isEditingTest />

const SIZES: Array<[string, number, ReactElement, () => HTMLElement]> = [
  ['Back on a detail page', 32, <DetailHeader key="a" name="Nightly" backHref="/suites" />, () => screen.getByTestId('detail-back-btn')],
  [
    'Run on a list row',
    32,
    <EntityRowActions key="b" entityId="s1" entityName="Nightly" editHref="/suites/s1" onRun={nothing} onDelete={nothing} onDuplicate={nothing} />,
    () => screen.getByRole('button', { name: 'Run Nightly' }),
  ],
  [
    'Edit on an Environment row',
    32,
    <EnvironmentRowActions key="c" environmentId="e1" environmentName="QA" usage={0} onEdit={nothing} onDuplicate={nothing} onDelete={nothing} />,
    () => screen.getByRole('button', { name: 'Edit QA' }),
  ],
  [
    'Remove in a Network table',
    32,
    <NetworkRemoveButton key="d" aria-label="Remove host" onClick={nothing} />,
    () => screen.getByRole('button', { name: 'Remove host' }),
  ],
  [
    'Run in a narrow toolbar',
    32,
    <SplitButton key="e" label="Run" iconOnly onPrimaryClick={nothing} options={[]} />,
    () => screen.getByRole('button', { name: 'Run' }),
  ],
  [
    'Focus Current in a narrow toolbar',
    32,
    <FocusCurrentButton key="f" iconOnly onFocusCurrent={nothing} />,
    () => screen.getByRole('button', { name: /Focus/ }),
  ],
  [
    'Delete on a condition',
    32,
    <ActionButtons key="g" pathStr="0" index={0} total={2} isNested={false} onDelete={nothing} onMoveUp={nothing} onMoveDown={nothing} />,
    () => screen.getByRole('button', { name: /^Delete assertion/ }),
  ],
  [
    'the pencil of a sidebar section',
    28,
    <MetadataSidebar
      key="h"
      testId="suite-metadata-sidebar"
      description="All of it"
      status="passed"
      tags={[]}
      createdAt="2026-01-01T00:00:00Z"
      updatedAt="2026-01-01T00:00:00Z"
      variables={{}}
      onEditDetails={nothing}
      onEditVariables={nothing}
      onCollapse={nothing}
    />,
    () => screen.getByTestId('edit-details-btn'),
  ],
  [
    'the canvas shortcuts button',
    28,
    <HintPopoverToggle key="i" isOpen={false} onToggle={nothing} />,
    () => screen.getByRole('button', { name: 'Toggle keyboard shortcuts' }),
  ],
  [
    'the console arrow',
    24,
    CONSOLE_HEADER,
    () => screen.getByRole('button', { name: 'Toggle console' }),
  ],
  ['Copy logs in the console header', 24, CONSOLE_HEADER, () => screen.getByRole('button', { name: 'Copy logs' })],
  ['Download logs in the console header', 24, CONSOLE_HEADER, () => screen.getByRole('button', { name: 'Download logs' })],
  ['the Text Size minus', 24, TEXT_SIZE, () => screen.getByRole('button', { name: 'Decrease text size' })],
  ['the Text Size plus', 24, TEXT_SIZE, () => screen.getByRole('button', { name: 'Increase text size' })],
  ['Save during a run', 32, RUNNING_TOOLBAR, () => screen.getByRole('button', { name: 'Save' })],
  ['Edit during a run', 32, RUNNING_TOOLBAR, () => screen.getByRole('button', { name: 'Edit' })],
]

const SIDEBAR = SIZES.find(([name]) => name === 'the pencil of a sidebar section')![2]
const ENVIRONMENT_ROW = SIZES.find(([name]) => name === 'Edit on an Environment row')![2]

type EditColumn = { id?: string; cell?: unknown }

/** The Actions cell of a row named Nightly. */
function actionsCell(columns: EditColumn[]): ReactElement {
  const cell = columns.find((column) => column.id === 'actions')!.cell as (context: unknown) => ReactElement
  return cell({ row: { original: { id: 'n1', name: 'Nightly' }, index: 0 } })
}

const NAMES: Array<[string, string, string, ReactElement]> = [
  ['the pencil of the Details section', 'Edit Details', 'edit-details-btn', SIDEBAR],
  ['the pencil of the Variables section', 'Edit Variables', 'edit-variables-btn', SIDEBAR],
  [
    'the exclude button of a Test on the Suite page',
    'Exclude Nightly',
    'test-exclude-btn',
    actionsCell(getSuiteTestsEditColumns({ onExcludeTest: nothing })),
  ],
  [
    'the exclude button of a Suite on the Regression page',
    'Exclude Nightly',
    'suite-exclude-btn',
    actionsCell(getRegressionSuitesEditColumns({ onExcludeSuite: nothing })),
  ],
  ['the menu button of an Environment row', 'More actions', 'action-menu-trigger', ENVIRONMENT_ROW],
]

describe('icon buttons', () => {
  it.each(SIZES)('%s is %i px', (_name, size, control, find) => {
    renderInRouter(control)
    expect(find()).toBeInTheDocument()

    expect(iconButtonSize(find())).toBe(size)
  })

  it.each(NAMES)('%s is named %s', (_button, name, testId, control) => {
    renderInRouter(control)

    expect(screen.getByRole('button', { name })).toBe(screen.getByTestId(testId))
  })
})
