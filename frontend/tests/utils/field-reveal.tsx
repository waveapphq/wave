import type { ReactNode } from 'react'
import { act } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'

import { FieldRevealContext, type FieldRevealValue } from '@/components/shared/fields/field-reveal'

function reportNothing(): void {
  // No Save to hold here: the test reads the fields themselves.
}

const SAVE_PRESSED: FieldRevealValue = { revealed: true, report: reportNothing }

/** Fields as a sheet holds them once Save was pressed with hidden problems: every error shows (FIELDERR-3). */
export function SavePressed({ children }: Readonly<{ children: ReactNode }>) {
  return <FieldRevealContext value={SAVE_PRESSED}>{children}</FieldRevealContext>
}

/** Focuses `field` and tabs out of it, so it counts as left. */
export async function leaveField(user: UserEvent, field: HTMLElement): Promise<void> {
  act(() => field.focus())
  await user.tab()
}
