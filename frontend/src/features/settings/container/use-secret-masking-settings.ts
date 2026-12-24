/** Settings > General > Secret Masking: the surfaces that reveal secrets, staged until Save. */

import { useCallback, useState } from 'react'
import {
  fetchMaskingSettings,
  setMaskingSettings,
  type MaskingSettings,
  type MaskingSettingsApiResponse,
  type MaskingSettingsPartial,
} from '@/features/settings/api/admin'
import type { GeneralPageState } from '@/features/settings/components/general-page'
import { useActivationRead } from '@/features/settings/container/use-activation-read'
import { useStagedFields } from '@/features/settings/container/use-staged-fields'
import { alreadyReported } from '@/features/workbench/lib/already-reported'
import { useMaskingSettingsStore } from '@/stores/masking-settings-store'

export interface UseSecretMaskingSettingsResult extends GeneralPageState {
  /** Set once the first read has answered. */
  staged?: MaskingSettings
  stage: <K extends keyof MaskingSettings>(field: K, value: MaskingSettings[K]) => void
}

const API_NAME: Record<keyof MaskingSettings, keyof MaskingSettingsApiResponse> = {
  runOutput: 'run_output',
  testVariables: 'test_variables',
  sharedVariables: 'shared_variables',
  credentialInputs: 'credential_inputs',
}
const FLAG_KEYS = Object.keys(API_NAME) as Array<keyof MaskingSettings>

function fromApi(flags: MaskingSettingsApiResponse): MaskingSettings {
  return {
    runOutput: flags.run_output,
    testVariables: flags.test_variables,
    sharedVariables: flags.shared_variables,
    credentialInputs: flags.credential_inputs,
  }
}

/** Only the flags that differ from the saved ones, under their API names. */
function changedFlags(saved: MaskingSettings, staged: MaskingSettings): MaskingSettingsPartial {
  return Object.fromEntries(
    FLAG_KEYS.filter((key) => staged[key] !== saved[key]).map((key) => [API_NAME[key], staged[key]]),
  )
}

export function useSecretMaskingSettings(active: boolean): UseSecretMaskingSettingsResult {
  const [saved, setSaved] = useState<MaskingSettings | undefined>()

  const keep = useCallback((answer: MaskingSettingsApiResponse) => {
    const flags = fromApi(answer)
    setSaved(flags)
    // The rest of the app masks from the store, so a read brings it in line with the server.
    useMaskingSettingsStore.getState().set(flags)
  }, [])
  const send = useCallback(async (update: MaskingSettingsPartial) => keep(await setMaskingSettings(update)), [keep])

  const { staged, dirty, saving, stage, cancel, save } = useStagedFields({
    saved,
    toUpdate: changedFlags,
    send,
    failureTitle: 'Could Not Save Secret Masking',
  })
  const { status, error, retry } = useActivationRead(active, dirty, fetchMaskingSettings, keep)

  return {
    status,
    error,
    retry,
    staged: status === 'loaded' ? staged : undefined,
    dirty,
    saving,
    stage,
    cancel,
    save: () => {
      save().catch(alreadyReported)
    },
  }
}
