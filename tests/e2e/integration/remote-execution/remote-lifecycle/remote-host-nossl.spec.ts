/** The host check refuses a host whose Python has no ssl module (REQ-3.4.1.3). */

import fs from 'fs'
import path from 'path'
import { test, expect } from '../../../helpers/playwright-fixtures'
import { importValidateAndNavigate } from '../../../helpers/fixture-import'
import { getLogTexts, waitForLogText } from '../../../helpers/log-reader'
import { expectNodeStatus, startRun } from '../../../helpers/k8s-run'
import { SSH_FIXTURE_HOST_SENTINEL, SSH_NOSSL_PORT } from '../../../helpers/config'

const NO_SSL_TEXT = "Remote interpreter 'python3' has no ssl module; Remote Execution needs Python with ssl"

const NODE = {
  sshOpen: 'cd8fa4ae-97ee-5c98-8482-0739fbb94636',
  sshSsl: '75efc11b-5f21-5791-ad79-eee0fb352ddc',
  logHost: 'db8260a7-85cc-5adb-a5e6-3e1316c8ab73',
  container: '60f90353-35ab-5ab2-ad41-582f41ba4746',
  logBody: 'd059fe62-e379-5719-a262-3d077023f2b3',
  logThen: 'b27514e7-6217-510f-80ee-be24c4a0ef7a',
} as const

test.describe('Remote Execution on a host whose Python has no ssl module', () => {
  test('the Remote Execution Block fails at the host check before any body Block runs', async ({ page }) => {
    test.setTimeout(180_000)
    const fixture = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, 'fixture-host-nossl.json'), 'utf-8'),
    ) as Record<string, any>

    await test.step('the fixture opens its session on the host without ssl', () => {
      const open = (fixture.workflow.nodes as Array<Record<string, any>>).find((node) => node.id === NODE.sshOpen)
      expect(open?.data.config.values.host).toBe(SSH_FIXTURE_HOST_SENTINEL)
      expect(String(open?.data.config.values.port)).toBe(SSH_NOSSL_PORT)
    })

    await importValidateAndNavigate(page, fixture, { injectSsh: true })
    const status = await startRun(page)
    await expect(status).not.toHaveAttribute('data-status', 'running', { timeout: 120_000 })

    await test.step('the host python3 cannot import ssl', async () => {
      await waitForLogText(page, 'nossl-host ssl=nossl', 20_000)
      await expectNodeStatus(page, NODE.sshOpen, 'success')
    })

    const logs = await waitForLogText(page, NO_SSL_TEXT, 20_000)

    await test.step('the container failed with the host check text and nothing after it ran', async () => {
      const all = logs.join('\n')
      expect(logs.some((text) => text.includes(NO_SSL_TEXT)), all).toBe(true)
      await expectNodeStatus(page, NODE.container, 'failed')
      await expect(status).toHaveAttribute('data-status', 'failed')
      const texts = await getLogTexts(page)
      expect(texts, 'the body Block never runs').not.toContain('nossl-body-ran')
      expect(texts, 'the then Block never runs').not.toContain('nossl-then-ran')
      expect(texts.some((text) => text.includes('Remote Execution worker on the host stopped')), all).toBe(false)
      await expect(page.locator(`[data-testid="workflow-node-${NODE.logBody}"]`)).not.toHaveAttribute(
        'data-execution-status',
        'success',
      )
    })
  })
})
