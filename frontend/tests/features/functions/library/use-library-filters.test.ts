/** `useLibraryFilters` keeps only the search and selected tags; the server filters (CANVAS-205). */

import { describe, it, expect } from 'vitest'
import { renderHook, act } from '@testing-library/react'

import {
  LIBRARY_SEARCH_FIELDS,
  useLibraryFilters,
} from '@/features/functions/library/use-library-filters'


describe('useLibraryFilters - tag toggling', () => {
  it('adds a tag on first toggle and removes it on second toggle', () => {
    expect(useLibraryFilters).toHaveLength(0)
    const { result } = renderHook(() => useLibraryFilters())
    act(() => result.current.toggleTag('mail'))
    expect(result.current.selectedTags).toEqual(['mail'])
    act(() => result.current.toggleTag('mail'))
    expect(result.current.selectedTags).toEqual([])
  })
})


describe('useLibraryFilters - clear', () => {
  it('clearFilters resets search and selected tags', () => {
    expect(useLibraryFilters).toHaveLength(0)
    const { result } = renderHook(() => useLibraryFilters())
    act(() => result.current.setSearch('greet'))
    act(() => result.current.toggleTag('mail'))
    expect(result.current.hasActiveFilters).toBe(true)
    act(() => result.current.clearFilters())
    expect(result.current.search).toBe('')
    expect(result.current.selectedTags).toEqual([])
    expect(result.current.hasActiveFilters).toBe(false)
  })

  it('treats a search of spaces as no filter', () => {
    expect(useLibraryFilters).toHaveLength(0)
    const { result } = renderHook(() => useLibraryFilters())
    act(() => result.current.setSearch('   '))
    expect(result.current.hasActiveFilters).toBe(false)
  })
})


describe('useLibraryFilters - server search fields', () => {
  it('reads name, description and tags', () => {
    expect(LIBRARY_SEARCH_FIELDS).toEqual(['name', 'description', 'tags'])
  })
})
