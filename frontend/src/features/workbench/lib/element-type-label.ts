import { getControlById } from '@/features/workbench/lib/control-definitions'
import { getPluginById } from '@/features/workbench/lib/plugin-definitions'

/** Palette display label for an element type ("http-client" -> "HTTP"). */
export function getElementTypeLabel(elementType: string): string {
  return getPluginById(elementType)?.name ?? getControlById(elementType)?.name ?? elementType
}
