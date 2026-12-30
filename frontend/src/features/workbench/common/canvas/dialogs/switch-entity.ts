/** What is open in the Workbench, as the windows about it name it. */
export type EntityKind = 'test' | 'function'

export interface OpenEntity {
  entityKind: EntityKind
  /** Null for a Test never saved. */
  currentName: string | null
}

/** A library Function opened on its own is named as a Function; otherwise the open Test (or untitled draft) is named. */
export function deriveSwitchEntity(
  functionViewMode: { name?: string } | null,
  editingTestName: string | null,
): OpenEntity {
  if (functionViewMode) {
    return { entityKind: 'function', currentName: functionViewMode.name ?? null }
  }
  return { entityKind: 'test', currentName: editingTestName }
}

/** The quoted name that opens a sentence; `This Test` for one never saved. */
export function entitySubject(entityKind: EntityKind, name: string | null): string {
  if (name) return `"${name}"`
  return entityKind === 'function' ? 'This Function' : 'This Test'
}
