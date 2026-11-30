#!/usr/bin/env node
// Duration-weighted E2E shard planner (greedy LPT); one bin owns the empty-db-dark project for the whole run.
// Usage:
//   one shard's slice:  node e2e-shard-plan.mjs --shards N --shard-index K --out-dir DIR --weights F --e2e-dir D [--specs LIST]
//   all shards preview: node e2e-shard-plan.mjs --shards N --artifacts DIR --weights F --e2e-dir D [--specs LIST]
//   --specs LIST packs only these comma-separated spec paths relative to tests/e2e.
//   --groups LIST plans only these comma-separated groups (default: functional,integration,visual).

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const EMPTY_DB_PROJECT = 'empty-db-dark'
// Each group's folder under tests/e2e and its Playwright config, in run order.
const GROUPS = [
  { name: 'functional', config: 'playwright.functional.config.ts' },
  { name: 'integration', config: 'playwright.integration.config.ts' },
  { name: 'visual', config: 'playwright.config.ts' },
]
// Shard 1 type-checks tests/e2e before its tests start (run-e2e-shard.sh).
const SHARD1_TYPECHECK_SECONDS = 12
// A profiled weight of 0 is a real, tiny file (all skipped or sub-second), not a missing one.
const ZERO_WEIGHT_SECONDS = 0.1

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`)
  return i !== -1 && i + 1 < process.argv.length ? process.argv[i + 1] : def
}

const nShards = Number(arg('shards', '4'))
const artifactsRoot = arg('artifacts')
const weightsPath = arg('weights')
const e2eDir = arg('e2e-dir')
const shardIndexArg = arg('shard-index')
const outDir = arg('out-dir')
const specsArg = arg('specs')
const groupNames = arg('groups', GROUPS.map((group) => group.name).join(',')).split(',')
const singleShard = shardIndexArg !== undefined

if (!Number.isInteger(nShards) || nShards < 1 || !weightsPath || !e2eDir) {
  console.error('e2e-shard-plan: --shards (>=1), --weights and --e2e-dir are required')
  process.exit(1)
}
if (singleShard) {
  const k = Number(shardIndexArg)
  if (!Number.isInteger(k) || k < 1 || k > nShards || !outDir) {
    console.error('e2e-shard-plan: --shard-index must be 1..N and paired with --out-dir')
    process.exit(1)
  }
} else if (!artifactsRoot) {
  console.error('e2e-shard-plan: provide --artifacts (all shards) or --shard-index + --out-dir')
  process.exit(1)
}

const unknownGroups = groupNames.filter((name) => !GROUPS.some((group) => group.name === name))
if (unknownGroups.length) {
  console.error(`e2e-shard-plan: unknown group: ${unknownGroups.join(', ')}`)
  process.exit(1)
}

const givenSpecs = specsArg === undefined ? [] : specsArg.split(',').map((spec) => spec.trim())

// A listed path as the group's --list names it, or null when it lies outside that group.
function groupFile(name, spec) {
  const rel = spec.replace(/^\.\//, '')
  return rel.startsWith(`${name}/`) ? rel.slice(name.length + 1) : null
}

// The listed files of a group, keyed the way --list names them, or null to plan every file.
function listedFiles(name) {
  if (specsArg === undefined) return null
  return new Set(givenSpecs.map((spec) => groupFile(name, spec)).filter((file) => file !== null))
}
const isListed = (listed, file) => listed === null || listed.has(file)

function playwrightCommand() {
  const local = path.resolve(e2eDir, 'node_modules', '.bin', 'playwright')
  return existsSync(local) ? [local, []] : ['npx', ['playwright']]
}

// File -> test count, in total and per project (--list runs no globalSetup and needs no backend).
function listTests(playwrightArgs) {
  const [command, prefix] = playwrightCommand()
  const out = execFileSync(command, [...prefix, 'test', ...playwrightArgs, '--list', '--reporter=json'], {
    cwd: e2eDir,
    env: { ...process.env, CI: '1' },
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
  const report = JSON.parse(out)
  const byFile = new Map()
  const walk = (suite) => {
    for (const spec of suite.specs || []) {
      const entry = byFile.get(spec.file) || { count: 0, projects: new Map() }
      for (const test of spec.tests || []) {
        entry.count++
        const project = test.projectName || ''
        entry.projects.set(project, (entry.projects.get(project) || 0) + 1)
      }
      byFile.set(spec.file, entry)
    }
    for (const child of suite.suites || []) walk(child)
  }
  for (const suite of report.suites || []) walk(suite)
  return byFile
}

function median(values) {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

// Seconds per test for one group: median over its profiled files of weight / test count.
function secondsPerTest(list, table) {
  const ratios = []
  for (const [file, entry] of list) {
    const weight = table[file]
    if (typeof weight === 'number' && weight > 0 && entry.count > 0) ratios.push(weight / entry.count)
  }
  return ratios.length ? median(ratios) : 1
}

// A file missing from the profile weighs its test count x the group's seconds per test.
function makeGroup(list, table) {
  const perTest = secondsPerTest(list, table)
  const missing = []
  const weightOf = (file) => {
    const weight = table[file]
    if (typeof weight === 'number' && weight >= 0) return Math.max(weight, ZERO_WEIGHT_SECONDS)
    missing.push(file)
    return list.get(file).count * perTest
  }
  return { perTest, missing, weightOf }
}

const weights = JSON.parse(readFileSync(weightsPath, 'utf8'))

const planned = GROUPS.filter((group) => groupNames.includes(group.name)).map(({ name, config }) => {
  const list = listTests([`--config=${config}`])
  return { name, list, listed: listedFiles(name), ...makeGroup(list, weights[name] || {}) }
})

// A listed file no config picks up would run nothing, so the plan stops with exit 2.
const unpicked = givenSpecs.filter(
  (spec) => !planned.some(({ name, list }) => list.has(groupFile(name, spec))),
)
if (unpicked.length) {
  for (const spec of unpicked) console.log(`Not in any Playwright config: ${spec}`)
  process.exit(2)
}

const items = []
// A file with tests in empty-db-dark and in another project splits its weight by test count.
const emptyDbFiles = []
let emptyDbWeight = 0
let emptyDbTestCount = 0
for (const { name, list, listed, weightOf } of planned) {
  for (const [file, entry] of list) {
    if (!isListed(listed, file)) continue
    const fileWeight = weightOf(file)
    const emptyDbTests = entry.projects.get(EMPTY_DB_PROJECT) || 0
    if (emptyDbTests) {
      emptyDbFiles.push(file)
      emptyDbWeight += (fileWeight * emptyDbTests) / entry.count
      emptyDbTestCount += emptyDbTests
    }
    if (entry.count > emptyDbTests) {
      const weight = (fileWeight * (entry.count - emptyDbTests)) / entry.count
      items.push({ key: `${name}/${file}`, file, group: name, weight, tests: entry.count - emptyDbTests })
    }
  }
}
if (emptyDbFiles.length) {
  items.push({
    key: EMPTY_DB_PROJECT,
    file: null,
    group: null,
    weight: emptyDbWeight,
    tests: emptyDbTestCount,
  })
}

const bins = Array.from({ length: nShards }, () => ({
  files: Object.fromEntries(GROUPS.map(({ name }) => [name, []])),
  weights: Object.fromEntries(GROUPS.map(({ name }) => [name, 0])),
  emptyDb: false,
  preload: 0,
  total: 0,
  tests: 0,
}))
// A run of listed files skips the type-check.
bins[0].preload = nShards > 1 && specsArg === undefined ? SHARD1_TYPECHECK_SECONDS : 0
bins[0].total = bins[0].preload

// Greedy LPT: heaviest first, each onto the currently-lightest bin (lowest index on a tie).
items.sort((a, b) => b.weight - a.weight || a.key.localeCompare(b.key))
for (const item of items) {
  let best = 0
  for (let i = 1; i < nShards; i++) {
    if (bins[i].total < bins[best].total) best = i
  }
  const bin = bins[best]
  bin.total += item.weight
  bin.tests += item.tests
  if (item.group) {
    bin.files[item.group].push(item.file)
    bin.weights[item.group] += item.weight
  } else {
    bin.emptyDb = true
    bin.weights.visual += item.weight
  }
}

const fmt = (n) => `${Math.round(n)}s`

function writeBin(dir, bin) {
  mkdirSync(dir, { recursive: true })
  const join = (list) => (list.length ? list.join('\n') + '\n' : '')
  for (const { name } of GROUPS) writeFileSync(path.join(dir, `plan-${name}.txt`), join(bin.files[name]))
  writeFileSync(path.join(dir, 'plan-empty-db.txt'), join(bin.emptyDb ? emptyDbFiles : []))
  writeFileSync(path.join(dir, 'plan-tests.txt'), `${bin.tests}\n`)
}

const nMissing = planned.reduce((sum, { missing }) => sum + missing.length, 0)
const perTestNote = planned.map(({ name, perTest }) => `${name} ${perTest.toFixed(2)}s`).join(', ')
const missingNote = `${nMissing} new file(s) weighted by test count (${perTestNote} per test)`
// The file count of each planned group, such as "3 functional + 1 integration + 2 visual".
const countNote = (countOf) => planned.map(({ name }) => `${countOf(name)} ${name}`).join(' + ')

if (singleShard) {
  const k = Number(shardIndexArg)
  const b = bins[k - 1]
  writeBin(outDir, b)
  console.log(
    `shard ${k}/${nShards} plan: ${countNote((name) => b.files[name].length)} files` +
      `${b.emptyDb ? ` + ${EMPTY_DB_PROJECT} (${emptyDbFiles.length} files, once per run)` : ''}` +
      ` (~${fmt(b.total)})${nMissing ? `; ${missingNote}` : ''}`,
  )
} else {
  for (let i = 0; i < nShards; i++) writeBin(path.join(artifactsRoot, `shard-${i + 1}`), bins[i])

  const totals = bins.map((b) => b.total)
  const max = Math.max(...totals)
  const min = Math.min(...totals)
  const ideal = totals.reduce((a, b) => a + b, 0) / nShards
  const owner = bins.findIndex((b) => b.emptyDb) + 1
  console.log(
    `Shard plan: ${nShards} bins, ${countNote((name) => items.filter((i) => i.group === name).length)}` +
      ` files; ${EMPTY_DB_PROJECT} (${emptyDbFiles.length} files, ${fmt(emptyDbWeight)}) runs once,` +
      ` in shard ${owner || '-'}`,
  )
  for (let i = 0; i < nShards; i++) {
    const b = bins[i]
    console.log(
      `  shard ${i + 1}: total ${fmt(b.total).padStart(6)}` +
        ` (${planned.map(({ name }) => `${name} ${fmt(b.weights[name]).padStart(5)} / ${String(b.files[name].length).padStart(3)}f`).join(', ')}` +
        `${b.emptyDb ? ` + ${EMPTY_DB_PROJECT}` : ''}${b.preload ? `, type-check ${fmt(b.preload)}` : ''})`,
    )
  }
  console.log(
    `  predicted balance: max ${fmt(max)} / ideal ${fmt(ideal)} / min ${fmt(min)}` +
      `  (spread ${fmt(max - min)}, ${((max / ideal - 1) * 100).toFixed(1)}% over ideal)`,
  )
  if (nMissing) {
    console.log(`  note: ${missingNote} - re-run generate-shard-weights.sh to refresh`)
  }
}
