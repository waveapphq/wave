// @vitest-environment node

/** The Settings page takes the four WAVE Server session handlers as required props (REQ-5.2.1.42). */

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import type { SettingsPageProps } from '@/features/settings/page/page'

type ServerHandlers = Pick<
  SettingsPageProps,
  'onServerRetry' | 'onServerDisconnect' | 'onServerDisconnectOthers' | 'onServerDisconnectAll'
>

// The type check fails while any of the four is optional.
const handlersRequired: ServerHandlers extends Required<ServerHandlers> ? true : false = true

const PAGE = readFileSync(resolve(__dirname, '..', '..', '..', '..', 'src', 'features', 'settings', 'page', 'page.tsx'), 'utf8')

describe('SettingsPage - WAVE Server session handlers', () => {
  it.each(['onServerRetry', 'onServerDisconnect', 'onServerDisconnectOthers', 'onServerDisconnectAll'])(
    'declares %s as a required prop and passes it on without a fallback',
    (handler) => {
      expect(handlersRequired).toBe(true)
      expect(PAGE).toMatch(new RegExp(`\\n\\s+${handler}:\\s`))
      expect(PAGE).not.toMatch(new RegExp(`\\n\\s+${handler}\\?:`))
      expect(PAGE).not.toMatch(new RegExp(`${handler}\\s*\\?\\?`))
    },
  )

  it('keeps no do-nothing fallback handler', () => {
    expect(PAGE).not.toMatch(/\bNOOP\b/)
  })
})
