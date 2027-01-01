/**
 * LiveBreadcrumbBar - live workbench wrapper over CanvasBreadcrumbBar.
 *
 * Consumes the shared workbench breadcrumb-context hook so segments + back
 * href reflect the current nav origin / tracked execution. Status + onReset
 * are forwarded from the live container.
 */

import { useNavigate } from 'react-router-dom'
import {
  CanvasBreadcrumbBar,
  type WorkflowStatus,
} from '@/features/workbench/common/canvas/chrome/canvas-breadcrumb-bar'
import { useBreadcrumbContext, type BreadcrumbSegment } from '@/features/workbench/hooks/use-breadcrumb-context'
import { useWorkflowStore } from '@/features/workbench/stores/workflow-store'
import { useDrillHandler } from '@/features/functions/canvas/use-drill-handler'

export interface LiveBreadcrumbBarProps {
  status: WorkflowStatus
  hasRunRemains?: boolean
  artifactsCount?: number
  testDataUploading?: boolean
  testDataInterrupted?: boolean
  onReset?: () => void
  onOpenArtifacts?: () => void
  onOpenTestData?: () => void
}

export function LiveBreadcrumbBar({
  status,
  hasRunRemains,
  artifactsCount,
  testDataUploading,
  testDataInterrupted,
  onReset,
  onOpenArtifacts,
  onOpenTestData,
}: Readonly<LiveBreadcrumbBarProps>) {
  const navigate = useNavigate()
  const { segments, backHref, pendingParents } = useBreadcrumbContext()
  const drillPath = useWorkflowStore((s) => s.drillPath)
  const functionViewMode = useWorkflowStore((s) => s.functionViewMode)
  const { popOne, popDrillTo } = useDrillHandler()

  // The library View's own Function is drill entry 1, so its root sits one level down (FN-BC-4).
  const rootDepth = functionViewMode ? 1 : 0
  // A part above the open Function goes out to it; any other part opens its page.
  const handleNavigate = (href: string) => {
    const depth = drillDepthOf(href, segments)
    if (depth === null) void navigate(href)
    else popDrillTo(depth)
  }

  return (
    <CanvasBreadcrumbBar
      path={segments}
      backHref={backHref}
      status={status}
      hasRunRemains={hasRunRemains}
      artifactsCount={artifactsCount}
      testDataUploading={testDataUploading}
      testDataInterrupted={testDataInterrupted}
      pendingParents={pendingParents}
      onBack={drillPath.length > rootDepth ? popOne : undefined}
      onReset={onReset}
      onOpenArtifacts={onOpenArtifacts}
      // A Function opened on its own has no test data (TDATA-3).
      onOpenTestData={functionViewMode ? undefined : onOpenTestData}
      onNavigate={handleNavigate}
    />
  )
}

/** How many Functions stay open when this part is clicked: 0 at the Test, null for the link of another page. */
function drillDepthOf(href: string, segments: BreadcrumbSegment[]): number | null {
  const isPart = ({ type, href: own, id }: BreadcrumbSegment) =>
    type === 'test' ? own === href : type === 'function' && (own === href || id === href)
  const part = segments.find(isPart)
  if (!part) return null
  if (part.type === 'test') return 0
  const depth = Number(part.id)
  return depth >= 1 ? depth : null
}
