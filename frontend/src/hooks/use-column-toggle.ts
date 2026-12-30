import { useCallback, useMemo } from 'react'
import type { Column } from '@/components/shared/filters/entity-filters'
import { useSessionLayoutState } from '@/hooks/use-session-layout-state'

/** The columns a table shows, kept for the browser session under the table's key (REQ-5.2.1.50). */
export function useColumnToggle(
  tableKey: string,
  columnSpecs: ReadonlyArray<{ id: string; label: string }>,
  defaultVisible: string[],
) {
  const [visibleColumnIds, setVisibleColumnIds] = useSessionLayoutState(`${tableKey}.columns`, defaultVisible)

  const columnDefs = useMemo<Column[]>(
    () => columnSpecs.map((c) => ({ id: c.id, label: c.label, visible: visibleColumnIds.includes(c.id) })),
    [visibleColumnIds, columnSpecs],
  )

  const handleColumnToggle = useCallback(
    (columnId: string, visible: boolean) => {
      setVisibleColumnIds(
        visible ? [...visibleColumnIds, columnId] : visibleColumnIds.filter((id) => id !== columnId),
      )
    },
    [visibleColumnIds, setVisibleColumnIds],
  )

  const columnVisibility = useMemo(() => {
    const vis: Record<string, boolean> = {}
    for (const c of columnSpecs) vis[c.id] = visibleColumnIds.includes(c.id)
    return vis
  }, [visibleColumnIds, columnSpecs])

  return { columnDefs, handleColumnToggle, columnVisibility }
}
