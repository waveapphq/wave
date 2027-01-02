/**
 * Profile data transform functions
 *
 * Pure utility functions for converting between API profile format
 * and modal/form data format.
 */

import type {
  Profile as ModalProfile,
  Parameter,
  Environment as ModalEnvironment,
} from '@/features/profiles/components/profile-form-modal'
import type { Profile, Environment } from '@/features/profiles/api/types'
import { randomUUID } from '@/lib/uuid'
import { isElementTypes, type ElementTypes } from '@/lib/variable-validation'
import { numberTextProblem, plainNumberText, wireNumber } from '@/lib/number-rule'
import { numberShapeType } from '@/lib/variable-format'
import { isStoredSecretValue } from '@/lib/secret-envelope'

// ============================================================================
// Type Guards & Helpers
// ============================================================================

/**
 * Typed parameter value structure from API
 */
interface TypedValue {
  type: Parameter['type']
  secret: boolean
  value: unknown
  /** An array / map value's element types (REQ-3.1.3.19). */
  elementTypes?: ElementTypes
}

/**
 * Check if a value is a typed parameter value
 */
function isTypedValue(val: unknown): val is TypedValue {
  return (
    val !== null &&
    typeof val === 'object' &&
    'type' in val &&
    'value' in val &&
    typeof (val as TypedValue).type === 'string'
  )
}

/**
 * Convert a typed value back to string for the form
 */
export function valueToString(value: unknown, type: Parameter['type']): string {
  if (value === null || value === undefined) return ''

  switch (type) {
    case 'boolean':
      return value === true ? 'true' : 'false'
    case 'integer':
    case 'float':
      return typeof value === 'number' ? plainNumberText(value) : String(value as string)
    case 'array':
    case 'map':
    case 'table':
      return typeof value === 'string' ? value : JSON.stringify(value)
    default:
      return typeof value === 'object' ? JSON.stringify(value) : String(value as string | number | boolean)
  }
}

/**
 * Detect type from a raw value, which carries no type info
 */
function detectType(value: unknown): Parameter['type'] {
  if (typeof value === 'number') return numberShapeType(value)
  if (typeof value === 'boolean') return 'boolean'
  if (Array.isArray(value)) {
    // Check if it's a table (2D array or object with headers/rows)
    if (value.length > 0 && Array.isArray(value[0])) return 'table'
    return 'array'
  }
  if (value !== null && typeof value === 'object') {
    // Check if it's a table format
    if ('headers' in value && 'rows' in value) return 'table'
    return 'map'
  }
  return 'string'
}

// ============================================================================
// API <-> Modal Transforms
// ============================================================================

const NO_DECLARED_TYPES: Readonly<Record<string, Parameter['type']>> = {}
const NO_DECLARED_SECRETS: ReadonlySet<string> = new Set()

/** A raw number, or digit text that keeps the number rule, reads as the declared number type; else by its shape. */
function rawValueType(value: unknown, declared: Parameter['type'] | undefined): Parameter['type'] {
  if (declared !== 'integer' && declared !== 'float') return detectType(value)
  const isNumber = typeof value === 'number' || (typeof value === 'string' && numberTextProblem(value, declared) === null)
  return isNumber ? declared : detectType(value)
}

/** Type and secret flag of the first provided value of `key` (K8SPROF-6); a declared secret is always secret. */
function detectParameterKind(
  environmentValues: Record<string, Record<string, unknown>>,
  key: string,
  declared: Parameter['type'] | undefined,
  declaredSecret: boolean,
): { type: Parameter['type'] | undefined; secret: boolean } {
  for (const envConfig of Object.values(environmentValues)) {
    const val = envConfig[key]
    if (!(key in envConfig) || val === null) continue
    if (isTypedValue(val)) return { type: val.type, secret: declaredSecret || val.secret }
    return { type: rawValueType(val, declared), secret: declaredSecret || isStoredSecretValue(val) }
  }
  return { type: declared, secret: declaredSecret }
}

/** Each environment's cell text for `key`, its element types, and the environments whose stored secret has no typed wrapper. */
function environmentCells(
  environmentValues: Record<string, Record<string, unknown>>,
  environments: Environment[],
  key: string,
  paramType: Parameter['type'],
): { values: Record<string, string>; elementTypes: Record<string, ElementTypes>; rawSecretEnvironments: string[] } {
  const values: Record<string, string> = {}
  const elementTypes: Record<string, ElementTypes> = {}
  const rawSecretEnvironments: string[] = []
  for (const env of environments) {
    const val = environmentValues[env.id]?.[key]
    if (isTypedValue(val)) {
      values[env.id] = valueToString(val.value, val.type)
      if (isElementTypes(val.elementTypes)) elementTypes[env.id] = val.elementTypes
    } else {
      values[env.id] = val === undefined ? '' : valueToString(val, paramType)
      if (isStoredSecretValue(val)) rawSecretEnvironments.push(env.id)
    }
  }
  return { values, elementTypes, rawSecretEnvironments }
}

/**
 * Transform API profile environment_values to modal parameters
 * Note: API stores per-environment configs; we transform to modal parameters
 * A value is either typed { type, secret, value } or raw
 */
export function environmentValuesToParameters(
  environmentValues: Record<string, Record<string, unknown>>,
  environments: Environment[],
  declaredTypes: Readonly<Record<string, Parameter['type']>> = NO_DECLARED_TYPES,
  declaredSecrets: ReadonlySet<string> = NO_DECLARED_SECRETS
): Parameter[] {
  // Collect all unique parameter names across all environments
  const allParamNames = new Set<string>()
  for (const envConfig of Object.values(environmentValues)) {
    for (const key of Object.keys(envConfig)) {
      allParamNames.add(key)
    }
  }

  // Create parameter for each unique name
  return Array.from(allParamNames).map((key) => {
    const detected = detectParameterKind(environmentValues, key, declaredTypes[key], declaredSecrets.has(key))
    const paramType = detected.type ?? 'string'
    const paramSecret = detected.secret
    const { values, elementTypes, rawSecretEnvironments } = environmentCells(environmentValues, environments, key, paramType)

    const parameter: Parameter = {
      id: randomUUID(),
      name: key,
      type: paramType,
      secret: paramSecret,
      values,
    }
    if (Object.keys(elementTypes).length > 0) parameter.elementTypes = elementTypes
    if (rawSecretEnvironments.length > 0) parameter.rawSecretEnvironments = rawSecretEnvironments
    return parameter
  })
}

/** An array / map value's element types for one environment, when it has any. */
function environmentElementTypes(
  param: Parameter,
  environmentId: string,
): ElementTypes | undefined {
  if (param.type !== 'array' && param.type !== 'map') return undefined
  return param.elementTypes?.[environmentId]
}

/** Return the appropriate empty/default value for a WAVE type */
function emptyValueForType(type: Parameter['type']): unknown {
  switch (type) {
    case 'integer':
    case 'float': return null
    case 'boolean': return false
    case 'array': return []
    case 'map': return {}
    case 'table': return { headers: [], rows: [] }
    default: return ''
  }
}

/** Parse a JSON string into a collection type, falling back to empty value */
function parseCollectionValue(value: string, type: Parameter['type']): unknown {
  try {
    return JSON.parse(value)
  } catch {
    return emptyValueForType(type)
  }
}

/**
 * Convert a string value to the appropriate type based on WAVE type
 */
export function convertValueToType(value: string, type: Parameter['type']): unknown {
  if (!value && value !== '0' && value !== 'false') {
    return emptyValueForType(type)
  }

  switch (type) {
    case 'integer':
    case 'float':
      return wireNumber(value, type)
    case 'boolean':
      return value === 'true'
    case 'array':
    case 'map':
    case 'table':
      return parseCollectionValue(value, type)
    default:
      return value
  }
}

// ============================================================================
// Table adapter
//
// Convert the profile's stored { headers, rows } table shape <-> the shared
// complex-body row-object model only at the editor boundary. The stored shape
// and the runtime binding stay unchanged - column types are inferred-from-cells
// editing aids, never persisted.
// ============================================================================

/** { headers, rows } -> header-keyed row objects (cell types preserved). */
export function headersRowsToRowObjects(table: {
  headers: string[]
  rows: unknown[][]
}): Record<string, unknown>[] {
  const candidate = table as unknown as { headers?: unknown; rows?: unknown } | null
  if (!candidate || typeof candidate !== 'object') return []
  const { headers, rows } = candidate
  if (!Array.isArray(headers) || !Array.isArray(rows)) return []
  return rows.map((row) => {
    const cells = Array.isArray(row) ? row : []
    const obj: Record<string, unknown> = {}
    headers.forEach((header, index) => {
      obj[String(header)] = cells[index]
    })
    return obj
  })
}

/** The value a typed wrapper carries: a stored secret and number text go as they are, exact past 2^53. */
function wrappedValue(value: string, type: Parameter['type']): unknown {
  const keepText = type === 'integer' || type === 'float' || isStoredSecretValue(value)
  return keepText ? value : convertValueToType(value, type)
}

/** A person's own secret of a typed profile needs the wrapper to carry its mark; a stored raw one is kept only by its bare mask. */
function isOwnSecret(param: Parameter, environmentId: string, declaredSecrets: ReadonlySet<string>): boolean {
  if (!param.secret || declaredSecrets.has(param.name)) return false
  const storedRaw = param.rawSecretEnvironments?.includes(environmentId) ?? false
  return !(storedRaw && isStoredSecretValue(param.values[environmentId]))
}

/**
 * Transform modal parameters to API config for a specific environment
 *
 * For custom profiles: sends wrapped format { type, secret, value } since backend
 * doesn't have a schema and needs this metadata.
 *
 * For typed profiles (ssh, database, etc.): sends simple values since backend
 * validates against its predefined schema; an own secret goes wrapped with its mark.
 */
export function parametersToConfig(
  parameters: Parameter[],
  environmentId: string,
  profileType: string,
  declaredSecrets: ReadonlySet<string> = NO_DECLARED_SECRETS
): Record<string, unknown> {
  const config: Record<string, unknown> = {}
  const isCustomType = !profileType || profileType.toLowerCase() === 'custom'

  for (const param of parameters) {
    if (param.name.trim()) {
      const value = param.values[environmentId]
      const elementTypes = environmentElementTypes(param, environmentId)

      if (elementTypes !== undefined) {
        // Element types store beside the value in the typed wrapper, on every profile type.
        config[param.name] = {
          type: param.type,
          secret: param.secret,
          value: convertValueToType(value, param.type),
          elementTypes,
        }
      } else if (isCustomType || isOwnSecret(param, environmentId, declaredSecrets)) {
        config[param.name] = {
          type: param.type,
          secret: param.secret,
          value: wrappedValue(value, param.type),
        }
      } else if ((param.type === 'integer' || param.type === 'float') && value.trim() === '') {
        // An empty number is not provided (K8SPROF-6), never zero.
        config[param.name] = null
      } else {
        // Typed profiles: send simple values, backend validates against schema
        config[param.name] = convertValueToType(value, param.type)
      }
    }
  }
  return config
}

/**
 * Get all environment configs from parameters
 * Returns a map of environmentId -> config
 */
export function parametersToAllConfigs(
  parameters: Parameter[],
  environments: Environment[],
  profileType: string,
  declaredSecrets?: ReadonlySet<string>
): Record<string, Record<string, unknown>> {
  const configs: Record<string, Record<string, unknown>> = {}
  for (const env of environments) {
    configs[env.id] = parametersToConfig(parameters, env.id, profileType, declaredSecrets)
  }
  return configs
}

/**
 * Transform API Profile to Modal Profile
 */
export function apiProfileToModalProfile(
  profile: Profile,
  environments: Environment[],
  declaredTypes?: Readonly<Record<string, Parameter['type']>>,
  declaredSecrets?: ReadonlySet<string>
): ModalProfile {
  return {
    id: profile.id,
    name: profile.name,
    type: profile.type,
    description: profile.description,
    tags: profile.tags,
    usage: profile.usage,
    parameters: environmentValuesToParameters(profile.environmentValues, environments, declaredTypes, declaredSecrets),
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
  }
}

/**
 * Transform API environments to modal environments
 */
export function apiEnvsToModalEnvs(envs: Environment[]): ModalEnvironment[] {
  return envs.map((e) => ({
    id: e.id,
    name: e.name,
    tags: e.tags ?? [],
  }))
}
