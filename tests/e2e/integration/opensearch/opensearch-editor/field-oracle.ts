/** The field list Get fields answers for an index pattern, read from the cluster as `admin` (OS-13). */

import { expect } from '../../../helpers/playwright-fixtures'
import { openSearchRequest } from '../../../helpers/opensearch-stack'

// The metadata fields the backend field list leaves out (connectivity/opensearch/_fields.py).
const METADATA_FIELDS = new Set([
  '_id',
  '_index',
  '_routing',
  '_source',
  '_seq_no',
  '_version',
  '_ignored',
  '_field_names',
  '_nested_path',
  '_doc_count',
  '_feature',
  '_data_stream_timestamp',
])

type FieldCaps = Record<string, Record<string, { type: string }>>

/** Every `_field_caps` name with its types, metadata left out. */
async function fieldCaps(index: string): Promise<FieldCaps> {
  const answer = await openSearchRequest(
    'GET',
    `/${encodeURIComponent(index)}/_field_caps?fields=*&ignore_unavailable=true&allow_no_indices=true`,
  )
  expect(answer.status, `_field_caps on ${index}: ${answer.text.slice(0, 400)}`).toBe(200)
  const fields = answer.json.fields as FieldCaps
  return Object.fromEntries(Object.entries(fields).filter(([name]) => !METADATA_FIELDS.has(name)))
}

/** The names Get fields lists: sorted A to Z, without an `object` field that has sub-fields. */
export async function getFieldsOracle(index: string): Promise<string[]> {
  const caps = await fieldCaps(index)
  const names = Object.keys(caps)
  const isParent = (name: string): boolean =>
    Object.values(caps[name]).every((cap) => cap.type === 'object') &&
    names.some((other) => other.startsWith(`${name}.`))
  return names.filter((name) => !isParent(name)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}

/** The object parents the index holds, which Get fields leaves out. */
export async function objectParents(index: string): Promise<string[]> {
  const caps = await fieldCaps(index)
  const kept = new Set(await getFieldsOracle(index))
  return Object.keys(caps)
    .filter((name) => !kept.has(name))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}
