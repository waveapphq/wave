/** useCurrentProfileNames: the current name of each bound profile, read by id (REQ-5.2.7.6). */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { Profile } from '@/features/profiles/api/types'

const profilesApi = vi.hoisted(() => ({
  fetchProfiles: vi.fn(),
  fetchProfile: vi.fn(),
}))

vi.mock('@/features/profiles/api/crud', () => profilesApi)

import { useCurrentProfileNames } from '@/features/workbench/hooks/use-current-profile-names'

/** Every profile read held open until the test answers it, by id and read number. */
function holdReads() {
  const answers = new Map<string, ((profile: Profile) => void)[]>()
  profilesApi.fetchProfile.mockImplementation(
    (id: string) =>
      new Promise<Profile>((resolve) => answers.set(id, [...(answers.get(id) ?? []), resolve])),
  )
  return (id: string, name: string, read = 0) => {
    const answer = answers.get(id)?.[read]
    if (!answer) throw new Error(`No read ${read} of profile '${id}' is open`)
    answer({ id, name } as Profile)
  }
}

beforeEach(() => {
  profilesApi.fetchProfile.mockReset()
})

describe('useCurrentProfileNames', () => {
  it('drops a read that answers after the bound profiles changed', async () => {
    const answer = holdReads()
    const { result, rerender } = renderHook(({ ids }) => useCurrentProfileNames(ids), {
      initialProps: { ids: ['old-id'] as readonly string[] },
    })
    expect(profilesApi.fetchProfile).toHaveBeenCalledWith('old-id')

    rerender({ ids: ['new-id'] })
    expect(profilesApi.fetchProfile).toHaveBeenCalledWith('new-id')
    await act(async () => answer('new-id', 'New Name'))
    await waitFor(() => expect(result.current.get('new-id')).toBe('New Name'))

    await act(async () => answer('old-id', 'Late Name'))

    expect(result.current.get('new-id')).toBe('New Name')
    expect(result.current.has('old-id')).toBe(false)
  })

  it('drops a read that answers after the view closed', async () => {
    const answer = holdReads()
    const { result, rerender } = renderHook(({ ids }) => useCurrentProfileNames(ids), {
      initialProps: { ids: ['bound-id'] as readonly string[] },
    })
    expect(profilesApi.fetchProfile).toHaveBeenCalledTimes(1)

    rerender({ ids: [] })
    rerender({ ids: ['bound-id'] })
    expect(profilesApi.fetchProfile).toHaveBeenCalledTimes(2)
    await act(async () => answer('bound-id', 'Closed View Name', 0))

    expect(result.current.has('bound-id')).toBe(false)
    await act(async () => answer('bound-id', 'Current Name', 1))
    await waitFor(() => expect(result.current.get('bound-id')).toBe('Current Name'))
  })
})
