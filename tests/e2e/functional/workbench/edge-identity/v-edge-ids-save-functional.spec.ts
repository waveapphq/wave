/** V-EDGE-IDS-SAVE-FUNCTIONAL: the run gate refuses an unsaved workflow and a stored Test whose wires repeat an id (REQ-3.2.1.1, REQ-5.2.4.3). */

import { test, expect, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import {
  cleanUp,
} from '../../../helpers/fn-block'
import { rawPersistTest } from '../../../helpers/fn-seed'
import { resolveEnvironmentId } from '../../../helpers/k8s-run'
import {
  REPEATED_ID,
  answerOf,
  cleanTest,
  repeatedIdMessage,
  repeatedTest,
  uniqueName,
  type TestDocument,
} from './edge-ids'

async function postTestDocument(request: APIRequestContext, doc: TestDocument) {
  return answerOf(await request.post(`${BACKEND_URL}/tests`, { data: doc }))
}

test.describe('V-EDGE-IDS-SAVE-FUNCTIONAL: a workflow whose wires repeat an id is refused as sent', () => {
  const testIds: string[] = []
  const functionIds: string[] = []

  test.afterEach(async ({ request }) => {
    await cleanUp(request, testIds, functionIds)
  })

  test('the run gate refuses an unsaved workflow and a stored Test that repeat a wire id', async ({ request }) => {
    const environmentId = await resolveEnvironmentId(request)
    const refusal = `Cannot run test: validation errors: ${repeatedIdMessage(REPEATED_ID)}`

    await test.step('A run of the canvas as it stands, sent unsaved, is refused', async () => {
      await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
      const doc = cleanTest(uniqueName('run-unsaved'))
      const created = await postTestDocument(request, doc)
      expect(created.status, `POST /tests of the clean Test: ${JSON.stringify(created.body)}`).toBe(201)
      const testId = String(created.body?.data?.id)
      testIds.push(testId)

      const answer = await answerOf(
        await request.post(`${BACKEND_URL}/workbench/run`, {
          data: {
            test_id: testId,
            environment_id: environmentId,
            workflow: repeatedTest('unused').workflow,
            variables: {},
          },
        }),
      )
      expect(answer.status, `POST /workbench/run answered ${answer.status}: ${JSON.stringify(answer.body)}`).toBe(400)
      expect([answer.error?.code, answer.error?.message]).toEqual(['VALIDATION_ERROR', refusal])
    })

    await test.step('A run of a stored Test that repeats a wire id is refused', async () => {
      await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
      const doc = repeatedTest(uniqueName('run-stored'))
      // The save refuses this Test, so it is stored through the admin bulk route.
      const testId = await rawPersistTest(request, {
        name: doc.name,
        nodes: doc.workflow.nodes,
        edges: doc.workflow.edges,
        variables: doc.variables,
      })
      testIds.push(testId)

      const answer = await answerOf(
        await request.post(`${BACKEND_URL}/workbench/run`, {
          data: { test_id: testId, environment_id: environmentId },
        }),
      )
      expect(answer.status, `POST /workbench/run answered ${answer.status}: ${JSON.stringify(answer.body)}`).toBe(400)
      expect([answer.error?.code, answer.error?.message]).toEqual(['VALIDATION_ERROR', refusal])
    })
  })
})
