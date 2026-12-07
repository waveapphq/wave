/**
 * useSshHosts Hook (REQ-4.5.14)
 *
 * Drives the SSH Hosts page: reads on activation while clean, stages the policy,
 * additions and removals, and writes them as one change set on Save.
 */

import { useCallback, useMemo, useState } from 'react'
import {
  DEFAULT_HOST_KEY_POLICY,
  fetchSshHosts,
  saveSshHosts,
  type HostKeyPolicy,
  type NewTrustedHost,
  type NewTrustedHostEntry,
  type SshHostsChange,
  type SshHostsView,
  type StagedTrustedHost,
  type TrustedHost,
} from '@/features/settings/api/ssh-hosts'
import {
  useActivationRead,
  type PageReadStatus,
} from '@/features/settings/container/use-activation-read'
import { useStagedRows, type StagedRowsChange } from '@/features/settings/container/use-staged-rows'
import { useSshHostPolicyStore } from '@/stores/ssh-host-policy-store'

export interface UseSshHostsResult {
  status: PageReadStatus
  error?: string
  policy: HostKeyPolicy
  hosts: StagedTrustedHost[]
  dirty: boolean
  saving: boolean
  setPolicy: (next: HostKeyPolicy) => void
  addHosts: (entries: NewTrustedHostEntry[]) => void
  removeHosts: (ids: string[]) => void
  cancel: () => void
  save: () => void
  retry: () => void
}

const NO_HOSTS: TrustedHost[] = []

type StagedAddition = StagedTrustedHost & NewTrustedHostEntry & { added: null; staged: true }

// Module-wide so ids stay unique across hook instances; a counter also works over plain LAN http.
let stagedCounter = 0

function nextStagedId(): string {
  stagedCounter += 1
  return `staged-${stagedCounter}`
}

/** Code-point order, as the backend sorts; ties keep their order. */
function byHost(a: StagedTrustedHost, b: StagedTrustedHost): number {
  if (a.host === b.host) return 0
  return a.host < b.host ? -1 : 1
}

function toWire({ host, port, key_type, key }: StagedAddition): NewTrustedHost {
  return { host, port, key_type, key }
}

/** Only the policy fields that differ from the saved ones, or undefined when none do. */
function policyChange(saved: HostKeyPolicy, staged: HostKeyPolicy): Partial<HostKeyPolicy> | undefined {
  const change: Partial<HostKeyPolicy> = {}
  if (staged.lock_trusted_hosts !== saved.lock_trusted_hosts) {
    change.lock_trusted_hosts = staged.lock_trusted_hosts
  }
  if (staged.default_block_action !== saved.default_block_action) {
    change.default_block_action = staged.default_block_action
  }
  return Object.keys(change).length > 0 ? change : undefined
}

const policyDiffers = (saved: HostKeyPolicy, staged: HostKeyPolicy) => policyChange(saved, staged) !== undefined

/** The canvas stamps new SSH Session Open Blocks with the policy every page read or Save returns. */
function stampPolicy(view: SshHostsView): void {
  useSshHostPolicyStore.getState().set(view.policy)
}

export function useSshHosts(active: boolean): UseSshHostsResult {
  const [saved, setSaved] = useState<SshHostsView | undefined>()

  const savedHosts = saved?.hosts ?? NO_HOSTS
  const savedPolicy = saved?.policy ?? DEFAULT_HOST_KEY_POLICY

  const send = useCallback(
    ({ field, additions, removed }: StagedRowsChange<HostKeyPolicy, StagedAddition>) => {
      const change: SshHostsChange = { add: additions.map(toWire), remove: removed }
      const changedPolicy = policyChange(savedPolicy, field)
      if (changedPolicy) change.policy = changedPolicy
      return saveSshHosts(change)
    },
    [savedPolicy],
  )

  const onSaved = useCallback((view: SshHostsView) => {
    setSaved(view)
    stampPolicy(view)
  }, [])

  const staged = useStagedRows<SshHostsView, StagedTrustedHost, StagedAddition, HostKeyPolicy>({
    savedRows: savedHosts,
    savedField: savedPolicy,
    fieldDiffers: policyDiffers,
    send,
    onSaved,
    failureTitle: 'Could Not Save SSH Hosts',
  })
  const { rows, addRows, cancel } = staged

  const hosts = useMemo(() => [...rows].sort(byHost), [rows])

  const applyRead = useCallback(
    (view: SshHostsView) => {
      setSaved(view)
      cancel()
      stampPolicy(view)
    },
    [cancel],
  )

  const { status, error, retry } = useActivationRead(active, staged.dirty, fetchSshHosts, applyRead)

  const addHosts = useCallback(
    (entries: NewTrustedHostEntry[]) => {
      addRows(
        entries.map((entry): StagedAddition => ({
          ...entry,
          id: nextStagedId(),
          added: null,
          staged: true,
        })),
      )
    },
    [addRows],
  )

  return {
    status,
    error,
    policy: staged.field,
    hosts,
    dirty: staged.dirty,
    saving: staged.saving,
    setPolicy: staged.setField,
    addHosts,
    removeHosts: staged.removeRows,
    cancel,
    save: staged.save,
    retry,
  }
}
