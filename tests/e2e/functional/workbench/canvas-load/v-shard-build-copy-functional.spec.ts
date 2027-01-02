/** V-SHARD-BUILD-COPY: the Workbench canvas loads while the shared frontend build folder is emptied and rebuilt. */

import fs from 'fs'
import path from 'path'
import { randomUUID } from 'node:crypto'
import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL, FRONTEND_URL } from '../../../helpers/config'

// The build folder every shard of a run shares: frontend/build at the clone's root.
const SHARED_BUILD = path.resolve(__dirname, '../../../../../frontend/build')

async function openEmptyCanvas(page: Page): Promise<void> {
  await page.request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  await page.goto('/workbench')
  await waitForCanvasLoad(page)
}

test.describe('V-SHARD-BUILD-COPY: a shard serves its own copy of the frontend build', () => {
  test('the Workbench canvas loads while the shared build folder is emptied, and after it is rebuilt', async ({
    page,
    request,
  }) => {
    expect(fs.existsSync(path.join(SHARED_BUILD, 'index.html')), 'the shared build folder holds a build').toBe(true)

    // Checked first, so the shared folder is never emptied while a shard still serves it.
    await test.step('a file added to the shared folder after the shard started is not served by it', async () => {
      const marker = `zz-shard-probe-${randomUUID()}`
      const probe = path.join(SHARED_BUILD, 'assets', `${marker}.js`)
      fs.writeFileSync(probe, `/* ${marker} */`)
      try {
        const served = await request.get(`${FRONTEND_URL}/assets/${marker}.js`)
        expect(await served.text(), 'the shard serves the shared build folder itself').not.toContain(marker)
      } finally {
        fs.rmSync(probe, { force: true })
      }
    })

    const aside = `${SHARED_BUILD}.zz-shard-copy-${randomUUID().slice(0, 8)}`
    fs.renameSync(SHARED_BUILD, aside)
    try {
      fs.mkdirSync(SHARED_BUILD)
      await test.step('the canvas loads while the shared folder is empty, as a rebuild leaves it first', async () => {
        expect(fs.readdirSync(SHARED_BUILD), 'nothing is left in the shared folder').toEqual([])
        await openEmptyCanvas(page)
      })
    } finally {
      fs.rmSync(SHARED_BUILD, { recursive: true, force: true })
      fs.renameSync(aside, SHARED_BUILD)
    }

    await test.step('the canvas loads again once the shared folder is rebuilt', async () => {
      await page.reload()
      await waitForCanvasLoad(page)
    })
  })
})
