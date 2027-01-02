import { useCallback, useMemo, useState } from 'react'
import {
  deleteRows,
  duplicateRows,
  recordToRows,
  variableRowsDiffer,
  type VariableRecord,
  type VariableRow,
} from '@/lib/variable-types'

interface VariablesOwner {
  variables: Record<string, VariableRecord>
}

/** State and handlers of the variables edit dialog of a detail page. */
export function useVariablesDialog(owner: VariablesOwner | null) {
  const [variablesDialogOpen, setVariablesDialogOpen] = useState(false)
  const [editVariables, setEditVariables] = useState<VariableRow[]>([])
  const [varSelectedIds, setVarSelectedIds] = useState<Set<string>>(new Set())

  const handleOpenVariablesDialog = useCallback((loadedOwner: VariablesOwner) => {
    setEditVariables(recordToRows(loadedOwner.variables))
    setVarSelectedIds(new Set())
    setVariablesDialogOpen(true)
  }, [])

  const handleVarBulkDelete = useCallback(() => {
    setEditVariables((prev) => deleteRows(prev, varSelectedIds))
    setVarSelectedIds(new Set())
  }, [varSelectedIds])

  const handleVarBulkDuplicate = useCallback(() => {
    const newRows = duplicateRows(editVariables, varSelectedIds)
    setEditVariables((prev) => [...prev, ...newRows])
    setVarSelectedIds(new Set())
  }, [varSelectedIds, editVariables])

  const variablesAreDirty = useMemo(
    () => (owner ? variableRowsDiffer(owner.variables, editVariables) : false),
    [owner, editVariables],
  )

  return {
    variablesDialogOpen,
    setVariablesDialogOpen,
    editVariables,
    setEditVariables,
    varSelectedIds,
    setVarSelectedIds,
    variablesAreDirty,
    handleOpenVariablesDialog,
    handleVarBulkDelete,
    handleVarBulkDuplicate,
  }
}
