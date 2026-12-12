/** `useLibraryFilters` - the library window's search text and picked tags, applied by the server; any picked tag matches (REQ-5.2.1.36). */

import { useState } from 'react'

import type { FunctionSearchField } from '@/features/functions/api/types'

/** What the library window's search reads (CANVAS-205). */
export const LIBRARY_SEARCH_FIELDS: FunctionSearchField[] = ['name', 'description', 'tags']

export interface UseLibraryFiltersResult {
  search: string
  setSearch: (value: string) => void
  selectedTags: string[]
  setSelectedTags: (tags: string[]) => void
  toggleTag: (tag: string) => void
  clearFilters: () => void
  hasActiveFilters: boolean
}

export function useLibraryFilters(initialSearch: string = ''): UseLibraryFiltersResult {
  const [search, setSearch] = useState(initialSearch)
  const [selectedTags, setSelectedTags] = useState<string[]>([])

  const hasActiveFilters = search.trim().length > 0 || selectedTags.length > 0

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    )
  }

  const clearFilters = () => {
    setSearch('')
    setSelectedTags([])
  }

  return {
    search,
    setSearch,
    selectedTags,
    setSelectedTags,
    toggleTag,
    clearFilters,
    hasActiveFilters,
  }
}
