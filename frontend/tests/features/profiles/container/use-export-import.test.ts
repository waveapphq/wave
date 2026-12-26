/**
 * Profile export/import hook tests - failure reporting.
 *
 * A failed export or bulk duplicate is reported in a toast; it is never silent. The success paths are covered by the list-container tests.
 *
 * Hook: frontend/src/features/profiles/container/use-export-import.ts
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'

vi.mock('@/features/profiles/api/crud', () => ({
  duplicateProfile: vi.fn(),
  deleteProfile: vi.fn(),
  fetchProfile: vi.fn(),
}))

vi.mock('@/features/profiles/api/import-export', () => ({
  exportProfile: vi.fn(),
  exportProfiles: vi.fn(),
}))

vi.mock('@/lib/download-blob', () => ({
  downloadBlob: vi.fn(),
}))

const mockToastError = vi.fn()
vi.mock('@/components/ui/toast', () => ({
  useToast: () => ({ error: mockToastError }),
}))

import { duplicateProfile, fetchProfile } from '@/features/profiles/api/crud'
import { exportProfile } from '@/features/profiles/api/import-export'
import { useExportImport } from '@/features/profiles/container/use-export-import'
import type { Profile } from '@/features/profiles/api/types'

const mockProfiles = [
  { id: 'p1', name: 'Production Database' },
  { id: 'p2', name: 'Staging Database' },
] as Profile[]

describe('useExportImport (profiles) - failure reporting', () => {
  const loadData = vi.fn().mockResolvedValue(undefined)
  const clearSelection = vi.fn()

  function renderExportImport(selectedIds: string[] = ['p1'], environmentsFailed = false) {
    return renderHook(() =>
      useExportImport(mockProfiles, selectedIds, environmentsFailed, loadData, clearSelection)
    )
  }

  beforeEach(() => {
    vi.clearAllMocks()
    loadData.mockResolvedValue(undefined)
  })

  describe('handleExportAction', () => {
    it('reports the reason and keeps the dialog open when the export fails', async () => {
      vi.mocked(exportProfile).mockRejectedValue(new Error('Export failed: Not Found'))
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const { result } = renderExportImport()

      act(() => {
        result.current.handleExportProfile('p1')
      })
      await act(async () => {
        await result.current.handleExportAction({ format: 'yaml', secrets: 'mask' })
      })

      expect(mockToastError).toHaveBeenCalledWith('Export failed: Not Found', 'Export Failed')
      expect(result.current.exportDialogOpen).toBe(true)
      expect(result.current.exportLoading).toBe(false)
      expect(consoleSpy).toHaveBeenCalledExactlyOnceWith(
        'Export failed:',
        expect.objectContaining({ message: 'Export failed: Not Found' })
      )
    })

    it('passes a non-Error rejection through verbatim', async () => {
      vi.mocked(exportProfile).mockRejectedValue('not an error object')
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const { result } = renderExportImport()

      act(() => {
        result.current.handleExportProfile('p1')
      })
      await act(async () => {
        await result.current.handleExportAction({ format: 'yaml', secrets: 'mask' })
      })

      expect(mockToastError).toHaveBeenCalledWith('not an error object', 'Export Failed')
      expect(consoleSpy).toHaveBeenCalledExactlyOnceWith('Export failed:', 'not an error object')
    })
  })

  describe('handleBulkDuplicate', () => {
    it('names every Profile and the reason once when every duplicate fails (REQ-5.2.1.35)', async () => {
      vi.mocked(duplicateProfile).mockRejectedValue(new Error('Conflict'))
      const { result } = renderExportImport(['p1', 'p2'])

      await act(async () => {
        await result.current.handleBulkDuplicate()
      })

      expect(mockToastError).toHaveBeenCalledExactlyOnceWith(
        '0 of 2 profiles were duplicated. Not duplicated: "Production Database", "Staging Database" (Conflict).',
        'Duplicate Failed'
      )
      expect(loadData).toHaveBeenCalled()
    })

    it('names the refused Profile and clears the selection when only some duplicates fail (REQ-5.2.1.35)', async () => {
      vi.mocked(duplicateProfile)
        .mockResolvedValueOnce({ id: 'p1-copy' } as never)
        .mockRejectedValueOnce(new Error('Conflict'))
      const { result } = renderExportImport(['p1', 'p2'])

      await act(async () => {
        await result.current.handleBulkDuplicate()
      })

      expect(mockToastError).toHaveBeenCalledWith(
        '1 of 2 profiles were duplicated. Not duplicated: "Staging Database" (Conflict).',
        'Duplicate Failed'
      )
      expect(clearSelection).toHaveBeenCalled()
      expect(loadData).toHaveBeenCalled()
    })

    it('passes a non-Error rejection through verbatim', async () => {
      vi.mocked(duplicateProfile).mockRejectedValue('not an error object')
      const { result } = renderExportImport(['p1'])

      await act(async () => {
        await result.current.handleBulkDuplicate()
      })

      expect(mockToastError).toHaveBeenCalledWith(
        '0 of 1 profiles were duplicated. Not duplicated: "Production Database" (not an error object).',
        'Duplicate Failed'
      )
    })
  })

  describe('handleBulkDelete', () => {
    it('asks with the name seen in the table for a Profile that cannot be read (REQ-5.2.1.35)', async () => {
      vi.mocked(fetchProfile)
        .mockResolvedValueOnce({ id: 'p1', name: 'Production Database 2' } as never)
        .mockRejectedValueOnce(new Error('Profile read failed'))
      const { result } = renderExportImport(['p1', 'p2'])

      await act(async () => {
        await result.current.handleBulkDelete()
      })

      expect(result.current.massDeleteNames).toEqual(['Production Database 2', 'Staging Database'])
      expect(mockToastError).not.toHaveBeenCalled()
    })
  })

  describe('refusals over a failed environments read', () => {
    const REFUSAL = 'Could not load environments. Try Again to load them.'

    it('refuses the bulk duplicate and issues no request', async () => {
      const { result } = renderExportImport(['p1', 'p2'], true)

      await act(async () => {
        await result.current.handleBulkDuplicate()
      })

      expect(duplicateProfile).not.toHaveBeenCalled()
      expect(loadData).not.toHaveBeenCalled()
      expect(clearSelection).not.toHaveBeenCalled()
      expect(mockToastError).toHaveBeenCalledWith(REFUSAL, 'Profiles Not Duplicated')
    })

  })
})
