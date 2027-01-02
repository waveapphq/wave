/**
 * Utility functions for backup-restore-tab components.
 */

export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}
