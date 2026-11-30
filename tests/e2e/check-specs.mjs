#!/usr/bin/env node
// Exit 0: every spec file is in a Playwright run; 1: names each that is not; 2: a config could not be listed.

import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const E2E_DIR = path.dirname(fileURLToPath(import.meta.url))
const CONFIGS = ['playwright.functional.config.ts', 'playwright.integration.config.ts', 'playwright.config.ts']
const SPEC_FOLDERS = ['functional', 'integration', 'visual']

function playwrightCommand() {
  const local = path.join(E2E_DIR, 'node_modules', '.bin', 'playwright')
  return existsSync(local) ? [local, []] : ['npx', ['playwright']]
}

// The spec files a config lists, relative to tests/e2e (--list runs no globalSetup and needs no backend).
function listedFiles(config) {
  const [command, prefix] = playwrightCommand()
  const args = [...prefix, 'test', '--list', '--reporter=json', `--config=${config}`]
  const done = spawnSync(command, args, { cwd: E2E_DIR, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  if (done.error) {
    console.log(done.error.message)
    process.exit(2)
  }
  if (done.status !== 0) {
    process.stdout.write(done.stdout)
    process.stderr.write(done.stderr)
    process.exit(2)
  }
  const report = JSON.parse(done.stdout)
  const files = new Set()
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      files.add(path.relative(E2E_DIR, path.resolve(report.config.rootDir, spec.file)))
    }
    for (const child of suite.suites ?? []) walk(child)
  }
  for (const suite of report.suites) walk(suite)
  return files
}

function specsOnDisk(folder) {
  return readdirSync(path.join(E2E_DIR, folder), { recursive: true })
    .filter((file) => file.endsWith('.spec.ts'))
    .map((file) => path.join(folder, file))
}

const listed = new Set(CONFIGS.flatMap((config) => [...listedFiles(config)]))
const specs = SPEC_FOLDERS.flatMap(specsOnDisk)
const lost = specs.filter((spec) => !listed.has(spec)).sort()

if (lost.length > 0) {
  for (const spec of lost) console.log(`Spec file in no Playwright run: ${spec}`)
  process.exit(1)
}
console.log(`${specs.length} spec files, each in a Playwright run.`)
