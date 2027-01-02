#!/usr/bin/env node
// Prints the compose services the given integration specs need: names on one line, `none` or `all`.

import { readFileSync } from 'node:fs'
import path from 'node:path'

const GROUP = 'integration/'

const args = process.argv.slice(2)
const mapFlag = args.indexOf('--map')
const mapPath = mapFlag === -1 ? undefined : args[mapFlag + 1]

if (!mapPath) {
  console.error('usage: e2e-spec-services.mjs --map F SPEC...')
  process.exit(2)
}

const specs = args.filter((_, i) => i !== mapFlag && i !== mapFlag + 1)

let servicesOf
try {
  servicesOf = JSON.parse(readFileSync(mapPath, 'utf-8'))
} catch {
  console.error(`e2e-spec-services: cannot read ${mapPath}`)
  process.exit(1)
}

const inGroup = specs.filter((spec) => spec.startsWith(GROUP))
const folders = new Set(inGroup.map((spec) => path.posix.dirname(spec.slice(GROUP.length))))
const unlisted = [...folders].filter((folder) => !Object.hasOwn(servicesOf, folder))

for (const folder of unlisted) {
  console.error(`No services listed for ${GROUP}${folder}: starting every service.`)
}

if (unlisted.length > 0) {
  console.log('all')
} else {
  const services = new Set([...folders].flatMap((folder) => servicesOf[folder]))
  console.log([...services].sort().join(' ') || 'none')
}
