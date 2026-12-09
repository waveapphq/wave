/** The stack's Oracle serves TLS only: its fixture blocks turn TLS on and trust the Oracle CA from a Test variable. */

import { expect } from '../../helpers/playwright-fixtures'
import { ORACLE_CA_CERT_PEM } from '../../helpers/config'

/** The Test variable an Oracle fixture block reads its CA Certificate from. */
export const ORACLE_CA_VARIABLE = 'ora_ca'

type OracleFixture = {
  workflow?: {
    nodes?: Array<{
      data?: { label?: string; expressionFields?: string[]; config?: { values?: Record<string, unknown> } }
    }>
  }
  variables?: Record<string, { value: unknown }>
}

/** A copy whose CA variable holds the Oracle CA, after checking each named Oracle block verifies against it. */
export function withOracleCa<T>(fixture: T, variable = ORACLE_CA_VARIABLE, skipLabels: readonly string[] = []): T {
  const copy = JSON.parse(JSON.stringify(fixture)) as T & OracleFixture
  const oracle = (copy.workflow?.nodes ?? []).filter(
    (node) =>
      node.data?.config?.values?.database_type === 'oracle' && !skipLabels.includes(node.data?.label ?? ''),
  )
  expect(oracle.length, 'the fixture holds an Oracle block').toBeGreaterThan(0)
  for (const node of oracle) {
    const values = node.data!.config!.values!
    const what = `Oracle block "${node.data!.label}"`
    expect(values.tls, `${what} turns TLS on: the stack's Oracle serves TLS only`).toBe(true)
    expect(values.verify_ssl, `${what} verifies the server certificate`).toBe(true)
    expect(values.ca_cert, `${what} reads its CA from the Test variable`).toBe(variable)
    expect(node.data!.expressionFields, `${what} reads CA Certificate as an expression`).toContain('ca_cert')
  }
  const slot = copy.variables?.[variable]
  expect(slot, `the fixture declares the Test variable "${variable}"`).toBeTruthy()
  slot!.value = ORACLE_CA_CERT_PEM
  return copy
}
