/** V-INSTANCE-CONFIG-STARTUP: WAVE starts from one config file and keeps its settings in it (REQ-5.2.7.1, REQ-4.5.1, REQ-4.7.13, REQ-4.7.15, REQ-4.7.17, REQ-4.7.18, REQ-4.7.20, REQ-4.5.14, REQ-4.5.16). */

import { randomBytes } from 'crypto'
import fs from 'fs'
import path from 'path'
import { test, expect, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import { configSection, readConfigText } from '../../../helpers/config-file'
import {
  EXAMPLE_CONFIG_TEXT,
  removeSpawnedBackends,
  SHIPPED_EXAMPLE_CONFIG_TEXT,
  spawnBackend,
  type SpawnedBackend,
} from '../../../helpers/spawn-backend'

type Json = Record<string, unknown>

const BACKUP_ENTITY_TYPES = [
  'certificates',
  'environments',
  'functions',
  'profiles',
  'regressions',
  'ssh_hosts',
  'suites',
  'system_variables',
  'tests',
]

/** A schedule that is on and never due while a test runs. */
const YEARLY_CRON = '0 3 1 1 *'

const MCP_USERNAME = 'e2e-startup-admin'
const MCP_PASSWORD = 'Startup-Plain-Pass-7431'

const NO_KEY_REFUSAL =
  "No secret encryption key configured: make one with 'poetry run wave-new-secret-key' in the backend folder, then set it as security.secret_key in the config file or as the WAVE_SECRET_KEY environment variable"

const UNKNOWN_SECTION = [
  '',
  'e2e_unknown_section:',
  '  # a comment WAVE does not own',
  '  note: kept',
  '  items:',
  '    - one',
  '    - two',
  '',
].join('\n')

/** What a WAVE that was never set up otherwise answers. */
const WORKBENCH_DEFAULTS = {
  runtime_options: { reset_state_on_run: false, pause_on_errors: false, pause_on_first_block: false },
  console: { timestamps: true, level: true, source: true, system_logs: true, text_size: 12 },
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** One whole log line; a line written while a request is served carries the request's short id. */
function logLine(level: 'INFO' | 'FATAL', message: string | RegExp): RegExp {
  const body = typeof message === 'string' ? escapeRegExp(message) : message.source
  return new RegExp(
    `^\\d{2}:\\d{2}:\\d{2}\\.\\d{3} ${level.padEnd(5)} (?:\\[[0-9a-f]{8}\\] )?${body}$`,
    'm'
  )
}

function expectRefusal(backend: SpawnedBackend, message: string | RegExp): void {
  expect(backend.exitCode, `the backend should have exited:\n${backend.output()}`).toBe(1)
  expect(backend.output()).toMatch(logLine('FATAL', message))
}

function expectRunning(backend: SpawnedBackend): void {
  expect(backend.exitCode, `the backend should be running:\n${backend.output()}`).toBeNull()
}

async function read(request: APIRequestContext, url: string): Promise<Json> {
  const response = await request.get(url)
  expect(response.ok(), `GET ${url} failed: ${response.status()}`).toBeTruthy()
  return (await response.json()) as Json
}

async function save(
  request: APIRequestContext,
  method: 'put' | 'patch',
  url: string,
  data: Json
): Promise<Json> {
  const response = await request[method](url, { data })
  expect(
    response.ok(),
    `${method.toUpperCase()} ${url} failed: ${response.status()} ${await response.text()}`
  ).toBeTruthy()
  return (await response.json()) as Json
}

async function schedule(request: APIRequestContext, backend: SpawnedBackend): Promise<Json> {
  return (await read(request, `${backend.baseUrl}/api/backup/schedule`)).data as Json
}

/** A folder beside the data folder, inside the backend's own temp folder. */
function backupFolder(backend: SpawnedBackend): string {
  return path.join(path.dirname(backend.dataDir), 'backups')
}

/** The `public_source` line as it sits under `certificates:` in the network section. */
function certificateSourceLine(source: 'builtin' | 'host'): RegExp {
  return new RegExp(`^  certificates:\\n(?:    .*\\n)*?    public_source: ${source}$`, 'm')
}

/** The config text without the named top-level sections. */
function withoutSections(text: string, names: string[]): string {
  let dropping = false
  return text
    .split('\n')
    .filter((line) => {
      if (/^[^\s#]/.test(line)) dropping = names.some((name) => line.startsWith(`${name}:`))
      return !dropping
    })
    .join('\n')
}

test.describe('V-INSTANCE-CONFIG-STARTUP: WAVE starts from one config file and keeps its settings in it', () => {
  test.afterEach(async () => {
    await removeSpawnedBackends()
  })

  test('STARTUP-1: a config file that does not exist stops the start', async () => {
    const backend = await spawnBackend({ configText: null })

    expect(fs.existsSync(backend.configFile)).toBe(false)
    expectRefusal(
      backend,
      `Config file not found: ${backend.configFile} (set WAVE_CONFIG_FILE to use another file)`
    )
  })

  test('STARTUP-2: a relative WAVE_CONFIG_FILE stops the start', async () => {
    const relative = 'wave-e2e-relative/config.yaml'
    const backend = await spawnBackend({ env: { WAVE_CONFIG_FILE: relative } })

    expectRefusal(backend, `WAVE_CONFIG_FILE must be an absolute path: ${relative}`)
  })

  test('STARTUP-2b: a config file holding a YAML list stops the start', async () => {
    const backend = await spawnBackend({ configText: '- one\n- two\n' })

    expectRefusal(backend, `Config file ${backend.configFile} does not hold a YAML mapping`)
  })

  test('STARTUP-2c: a config file that does not parse stops the start', async () => {
    const backend = await spawnBackend({ configText: 'logging:\n  level: [INFO\n' })

    // The reason is the parser's own wording.
    const prefix = escapeRegExp(`Config file ${backend.configFile} cannot be read: `)
    expectRefusal(backend, new RegExp(`${prefix}\\S.*`))
  })

  test('STARTUP-3: mcp.port 80 stops the start', async () => {
    const configText = EXAMPLE_CONFIG_TEXT.replace('\n  port: 8765\n', '\n  port: 80\n')
    expect(configText).toMatch(/^  port: 80$/m)
    const backend = await spawnBackend({ configText })

    expectRefusal(
      backend,
      `Config file ${backend.configFile}: mcp.port must be a whole number from 1024 to 65535`
    )
  })

  test('STARTUP-4: a plain mcp.auth_password stops the start', async () => {
    const configText = EXAMPLE_CONFIG_TEXT.replace('auth_password: null', 'auth_password: plain')
    expect(configText).toMatch(/^  auth_password: plain$/m)
    const backend = await spawnBackend({ configText })

    expectRefusal(
      backend,
      `Config file ${backend.configFile}: mcp.auth_password must be set from Settings > MCP Server, where it is stored sealed`
    )
  })

  test('STARTUP-5: an unknown WAVE_LOG_LEVEL stops the start', async () => {
    const backend = await spawnBackend({ env: { WAVE_LOG_LEVEL: 'verbose' } })

    expectRefusal(
      backend,
      'WAVE_LOG_LEVEL must be one of DEBUG, INFO, WARN, ERROR, FATAL: verbose'
    )
  })

  test('STARTUP-6: the example with a throwaway key starts and the log names the config file before the data folder', async ({
    request,
  }) => {
    const backend = await spawnBackend()

    expectRunning(backend)
    expect((await request.get(`${backend.baseUrl}/health`)).status()).toBe(200)

    const configLine = logLine('INFO', `Config file: ${backend.configFile}`)
    const dataLine = logLine('INFO', `Data folder: ${backend.dataDir}`)
    await expect.poll(() => backend.output()).toMatch(dataLine)
    const output = backend.output()
    expect(output).toMatch(configLine)
    expect(output.search(configLine)).toBeLessThan(output.search(dataLine))

    expect(await read(request, `${backend.baseUrl}/server/status`)).toMatchObject({
      config_file: backend.configFile,
      data_folder: backend.dataDir,
    })
    expect(fs.statSync(backend.dataDir).isDirectory()).toBe(true)
    expect(readConfigText(backend.configFile)).toBe(EXAMPLE_CONFIG_TEXT)
  })

  test('STARTUP-7: WAVE_ENV is ignored and the named config file is the one in use', async ({
    request,
  }) => {
    const backend = await spawnBackend({ env: { WAVE_ENV: 'production' } })

    expectRunning(backend)
    expect((await request.get(`${backend.baseUrl}/health`)).status()).toBe(200)
    expect(await read(request, `${backend.baseUrl}/server/status`)).toMatchObject({
      config_file: backend.configFile,
      data_folder: backend.dataDir,
    })
    expect(configSection(backend.configFile, 'logging')).toMatch(/^  level: INFO$/m)
    expect((await read(request, `${backend.baseUrl}/settings/log-level`)).level).toBe('INFO')
  })

  test('STARTUP-8: every saved setting reads back after a restart and the MCP password stays sealed', async ({
    request,
  }) => {
    const first = await spawnBackend()
    expectRunning(first)
    const file = first.configFile
    const backups = backupFolder(first)

    function expectFileHoldsSavedValues(): void {
      expect(configSection(file, 'logging')).toMatch(/^  level: DEBUG$/m)
      expect(configSection(file, 'secret_masking')).toMatch(/^  run_output: true$/m)
      const mcp = configSection(file, 'mcp')
      expect(mcp).toMatch(/^  port: 8799$/m)
      expect(mcp).toMatch(/^  auth_enabled: true$/m)
      expect(mcp).toMatch(new RegExp(`^  auth_username: "?${MCP_USERNAME}"?$`, 'm'))
      expect(mcp).toMatch(/^  auth_password: "?wave:enc:v1:[A-Za-z0-9+/=]+"?$/m)
      expect(readConfigText(file)).not.toContain(MCP_PASSWORD)
      const backup = configSection(file, 'backup')
      expect(backup).toMatch(/^    enabled: true$/m)
      expect(backup).toMatch(new RegExp(`^    cron: "?${escapeRegExp(YEARLY_CRON)}"?$`, 'm'))
      expect(backup).toMatch(new RegExp(`^    save_directory: "?${escapeRegExp(backups)}"?$`, 'm'))
      const network = configSection(file, 'network')
      expect(network).toMatch(/^    default_block_action: strict$/m)
      expect(network).toMatch(certificateSourceLine('host'))
    }

    await test.step('the file starts on the built-in certificate source', async () => {
      expect(configSection(file, 'network')).toMatch(certificateSourceLine('builtin'))
    })

    await test.step('each setting is saved through its own route', async () => {
      await save(request, 'put', `${first.baseUrl}/settings/log-level`, { level: 'DEBUG' })
      await save(request, 'put', `${first.baseUrl}/settings/secret-masking`, { run_output: true })
      await save(request, 'put', `${first.baseUrl}/mcp/settings`, {
        port: 8799,
        auth_enabled: true,
        auth_username: MCP_USERNAME,
        auth_password: MCP_PASSWORD,
      })
      await save(request, 'put', `${first.baseUrl}/api/backup/schedule`, {
        enabled: true,
        cron: YEARLY_CRON,
        save_directory: backups,
      })
      await save(request, 'patch', `${first.baseUrl}/network/ssh-hosts`, {
        policy: { default_block_action: 'strict' },
      })
      const certificates = await save(request, 'patch', `${first.baseUrl}/network/certificates`, {
        public_source: 'host',
      })
      expect((certificates.settings as Json).public_source).toBe('host')
    })

    await test.step('the config file holds each saved value, and the password only sealed', async () => {
      expectFileHoldsSavedValues()
    })

    await first.stop()
    const second = await spawnBackend({ reuse: first })
    expectRunning(second)
    expect(second.configFile).toBe(file)

    await test.step('every value reads back from the restarted backend', async () => {
      expect((await read(request, `${second.baseUrl}/settings/log-level`)).level).toBe('DEBUG')
      expect(await read(request, `${second.baseUrl}/settings/secret-masking`)).toMatchObject({
        run_output: true,
        test_variables: false,
        shared_variables: false,
        credential_inputs: false,
      })
      expect(await read(request, `${second.baseUrl}/mcp/settings`)).toMatchObject({
        enabled: false,
        port: 8799,
        bind: 'local',
        auth_enabled: true,
        auth_username: MCP_USERNAME,
        auth_password_set: true,
      })
      expect(await schedule(request, second)).toMatchObject({
        enabled: true,
        cron: YEARLY_CRON,
        save_directory: backups,
      })
      expect(await read(request, `${second.baseUrl}/network/ssh-hosts/policy`)).toEqual({
        lock_trusted_hosts: false,
        default_block_action: 'strict',
      })
      const certificates = await read(request, `${second.baseUrl}/network/certificates`)
      expect((certificates.settings as Json).public_source).toBe('host')
    })

    await test.step('the config file still holds each saved value after the restart', async () => {
      expectFileHoldsSavedValues()
    })

    await test.step('a saved schedule starts its scheduler again after the restart', async () => {
      const nextRun = (await schedule(request, second)).next_run as string
      expect(nextRun).toMatch(/^\d{4}-01-01T03:00:00\+00:00$/)
      await expect
        .poll(() => second.output())
        .toMatch(logLine('INFO', 'Periodic backup scheduler task created'))
      const nextRunLine = new RegExp(
        `${escapeRegExp(`Next periodic backup at ${nextRun} (in `)}\\d+${escapeRegExp(' seconds)')}`
      )
      await expect.poll(() => second.output()).toMatch(logLine('INFO', nextRunLine))
    })
  })

  test('STARTUP-9: WAVE_LOG_LEVEL wins at every start and a saved level applies at once', async ({
    request,
  }) => {
    const env = { WAVE_LOG_LEVEL: 'WARN' }
    const first = await spawnBackend({ env })
    expectRunning(first)
    const file = first.configFile

    await test.step('the variable beats the level in the file', async () => {
      expect(configSection(file, 'logging')).toMatch(/^  level: INFO$/m)
      expect((await read(request, `${first.baseUrl}/settings/log-level`)).level).toBe('WARN')
    })

    await test.step('a saved level is in force at once and written to the file', async () => {
      const saved = await save(request, 'put', `${first.baseUrl}/settings/log-level`, {
        level: 'DEBUG',
      })
      expect(saved.level).toBe('DEBUG')
      expect((await read(request, `${first.baseUrl}/settings/log-level`)).level).toBe('DEBUG')
      expect(configSection(file, 'logging')).toMatch(/^  level: DEBUG$/m)
    })

    await test.step('the next start is at the level of the variable, the file unchanged', async () => {
      await first.stop()
      const second = await spawnBackend({ reuse: first, env })
      expectRunning(second)
      expect((await read(request, `${second.baseUrl}/settings/log-level`)).level).toBe('WARN')
      expect(configSection(file, 'logging')).toMatch(/^  level: DEBUG$/m)
    })
  })

  test('STARTUP-10: a fresh config file gives the schedule and SSH policy defaults', async ({
    request,
  }) => {
    async function expectDefaults(backend: SpawnedBackend): Promise<void> {
      expectRunning(backend)
      const stored = await schedule(request, backend)
      expect(stored.entity_types).toEqual(BACKUP_ENTITY_TYPES)
      expect(stored.save_directory).toBe('~/wave-backups')
      expect(stored).toMatchObject({ enabled: false, cron: '', next_run: null })
      expect(await read(request, `${backend.baseUrl}/network/ssh-hosts/policy`)).toEqual({
        lock_trusted_hosts: false,
        default_block_action: 'disabled',
      })
    }

    await test.step('the example with a throwaway key', async () => {
      const backend = await spawnBackend()
      expect(configSection(backend.configFile, 'backup')).toMatch(/^    entity_types: null$/m)
      await expectDefaults(backend)
    })

    await test.step('a file without the network and backup sections', async () => {
      const configText = withoutSections(EXAMPLE_CONFIG_TEXT, ['network', 'backup'])
      expect(configText).not.toMatch(/^(network|backup):/m)
      expect(configText).toMatch(/^storage:$/m)
      await expectDefaults(await spawnBackend({ configText }))
    })
  })

  test('STARTUP-11: unknown keys and an unknown section survive a Save untouched', async ({
    request,
  }) => {
    const configText =
      EXAMPLE_CONFIG_TEXT.replace(
        'mcp:\n  enabled: false',
        'mcp:\n  e2e_unknown_key: kept\n  enabled: false'
      ).replace(
        '    lock_trusted_hosts: false',
        '    e2e_unknown_key: kept\n    lock_trusted_hosts: false'
      ) + UNKNOWN_SECTION
    expect(configText.match(/e2e_unknown/g)).toHaveLength(3)

    const backend = await spawnBackend({ configText })

    await test.step('the backend starts and ignores what it does not know', async () => {
      expectRunning(backend)
      expect((await request.get(`${backend.baseUrl}/health`)).status()).toBe(200)
      expect(await read(request, `${backend.baseUrl}/mcp/settings`)).toMatchObject({
        enabled: false,
        port: 8765,
      })
      expect(await read(request, `${backend.baseUrl}/network/ssh-hosts/policy`)).toEqual({
        lock_trusted_hosts: false,
        default_block_action: 'disabled',
      })
    })

    await test.step('a Save changes its own line and nothing else', async () => {
      await save(request, 'put', `${backend.baseUrl}/settings/log-level`, { level: 'DEBUG' })
      expect(readConfigText(backend.configFile)).toBe(
        configText.replace('\n  level: INFO\n', '\n  level: DEBUG\n')
      )
    })
  })

  test('STARTUP-12: turning the periodic backup schedule off stops the scheduler', async ({
    request,
  }) => {
    const backend = await spawnBackend()
    expectRunning(backend)
    const url = `${backend.baseUrl}/api/backup/schedule`

    await save(request, 'put', url, {
      enabled: true,
      cron: YEARLY_CRON,
      save_directory: backupFolder(backend),
    })
    await expect
      .poll(() => backend.output())
      .toMatch(logLine('INFO', 'Periodic backup scheduler task created'))

    const before = backend.output().length
    const off = await save(request, 'put', url, { enabled: false })

    // Off keeps none of the settings the page hides (REQ-4.7.16, SHELL-10).
    expect(off.data).toMatchObject({ enabled: false, cron: '', next_run: null })
    await expect
      .poll(() => backend.output().slice(before))
      .toMatch(logLine('INFO', 'Periodic backup scheduler stopped'))
    await expect
      .poll(() => backend.output().slice(before))
      .toMatch(logLine('INFO', 'No active periodic backup schedule'))
    expect(await schedule(request, backend)).toMatchObject({ enabled: false, next_run: null })
  })

  for (const { key, from, to, rule } of [
    { key: 'logging.run_level', from: '  run_level: INFO', to: '  run_level: verbose', rule: 'must be one of DEBUG, INFO, WARN, ERROR, FATAL' },
    { key: 'workbench.runtime_options.pause_on_errors', from: '    pause_on_errors: false', to: '    pause_on_errors: maybe', rule: 'must be true or false' },
    { key: 'workbench.console.text_size', from: '    text_size: 12', to: '    text_size: 9', rule: 'must be a whole number from 10 to 18' },
  ]) {
    test(`STARTUP-19: a wrong ${key} stops the start`, async () => {
      expect(EXAMPLE_CONFIG_TEXT.split('\n'), 'the example holds the setting').toContain(from)
      const backend = await spawnBackend({ configText: EXAMPLE_CONFIG_TEXT.replace(`\n${from}\n`, `\n${to}\n`) })

      expectRefusal(backend, `Config file ${backend.configFile}: ${key} ${rule}`)
    })
  }

  test('STARTUP-20: a config file without the run level and the workbench section starts on the defaults', async ({
    request,
  }) => {
    const configText = withoutSections(EXAMPLE_CONFIG_TEXT, ['workbench']).replace(/\n  run_level: .*\n/, '\n')
    expect(configText).not.toMatch(/^(workbench:|  run_level:)/m)
    const backend = await spawnBackend({ configText })

    expectRunning(backend)
    expect(await read(request, `${backend.baseUrl}/settings/log-level`)).toMatchObject({ level: 'INFO', run_level: 'INFO' })
    expect(await read(request, `${backend.baseUrl}/settings/workbench-defaults`)).toMatchObject(WORKBENCH_DEFAULTS)
  })

  test('STARTUP-21: both levels and the workbench defaults are saved in one write each and read back after a restart', async ({
    request,
  }) => {
    const first = await spawnBackend()
    expectRunning(first)
    const saved = {
      runtime_options: { reset_state_on_run: true, pause_on_errors: true, pause_on_first_block: true },
      console: { timestamps: false, level: false, source: false, system_logs: false, text_size: 14 },
    }

    expect(
      await save(request, 'put', `${first.baseUrl}/settings/log-level`, { level: 'WARN', run_level: 'DEBUG' }),
    ).toMatchObject({ level: 'WARN', run_level: 'DEBUG' })
    expect(await save(request, 'put', `${first.baseUrl}/settings/workbench-defaults`, saved)).toMatchObject(saved)
    expect(
      await save(request, 'put', `${first.baseUrl}/settings/workbench-defaults`, { console: { text_size: 15 } }),
      'a field left out keeps its value',
    ).toMatchObject({ ...saved, console: { ...saved.console, text_size: 15 } })
    const logging = configSection(first.configFile, 'logging')
    expect(logging).toMatch(/^  level: WARN$/m)
    expect(logging).toMatch(/^  run_level: DEBUG$/m)
    expect(configSection(first.configFile, 'workbench')).toMatch(/^    text_size: 15$/m)

    for (const wrong of [{ console: { text_size: 19 } }, { runtime_options: { pause_on_errors: 'maybe' } }]) {
      const refused = await request.put(`${first.baseUrl}/settings/workbench-defaults`, { data: wrong })
      expect(refused.status(), JSON.stringify(wrong)).toBe(400)
    }

    await first.stop()
    const second = await spawnBackend({ reuse: first })
    expectRunning(second)
    expect(await read(request, `${second.baseUrl}/settings/log-level`)).toMatchObject({ level: 'WARN', run_level: 'DEBUG' })
    expect(await read(request, `${second.baseUrl}/settings/workbench-defaults`)).toMatchObject({
      ...saved,
      console: { ...saved.console, text_size: 15 },
    })
  })

  test('STARTUP-13: no secret encryption key stops the start', async () => {
    const configText = SHIPPED_EXAMPLE_CONFIG_TEXT.replace('\n  secret_key: ""\n', '\n')
    expect(configText).not.toMatch(/^\s*secret_key:/m)
    expect(configText).toMatch(/^security:$/m)
    const backend = await spawnBackend({ configText })

    expectRefusal(backend, NO_KEY_REFUSAL)
  })

  test('STARTUP-13b: the example config exactly as shipped stops the start', async () => {
    expect(SHIPPED_EXAMPLE_CONFIG_TEXT).toMatch(/^  secret_key: ""$/m)
    const backend = await spawnBackend({ configText: SHIPPED_EXAMPLE_CONFIG_TEXT })

    expectRefusal(backend, NO_KEY_REFUSAL)
  })

  test('STARTUP-14: a secret encryption key that is not 32 bytes of base64 stops the start', async () => {
    const message =
      'Secret encryption key must be a base64-encoded 32-byte value. Check WAVE_SECRET_KEY / security.secret_key.'

    await test.step('text that is not base64', async () => {
      expectRefusal(await spawnBackend({ env: { WAVE_SECRET_KEY: 'not base64 at all!' } }), message)
    })

    await test.step('16 bytes of base64', async () => {
      const sixteenBytes = randomBytes(16).toString('base64')
      expectRefusal(await spawnBackend({ env: { WAVE_SECRET_KEY: sixteenBytes } }), message)
    })
  })

  test('STARTUP-15: another key on a data folder that holds the key sentinel stops the start', async () => {
    const first = await spawnBackend()
    expectRunning(first)
    expect(
      fs.existsSync(path.join(first.dataDir, 'secret_key_sentinel.yaml')),
      'the first start left the key sentinel in the data folder'
    ).toBe(true)
    await first.stop()

    const anotherKey = randomBytes(32).toString('base64')
    expect(readConfigText(first.configFile)).not.toContain(anotherKey)
    const second = await spawnBackend({ reuse: first, env: { WAVE_SECRET_KEY: anotherKey } })

    expectRefusal(second, /.*does not decrypt existing sealed data.*/)
  })

  test('STARTUP-16: no data folder set stops the start', async () => {
    const configText = withoutSections(EXAMPLE_CONFIG_TEXT, ['storage'])
    expect(configText).not.toMatch(/^storage:/m)
    expect(configText).toMatch(/^security:$/m)
    const backend = await spawnBackend({ configText })

    expectRefusal(
      backend,
      'Data folder not set: add storage.base_path to the config file or set WAVE_STORAGE_BASE_PATH'
    )
    expect(fs.existsSync(backend.dataDir), 'no data folder is made').toBe(false)
  })

  test('STARTUP-17: a relative WAVE_STORAGE_BASE_PATH stops the start', async () => {
    const backend = await spawnBackend({ env: { WAVE_STORAGE_BASE_PATH: 'data' } })

    expectRefusal(backend, 'WAVE_STORAGE_BASE_PATH must be an absolute path: data')
  })

  test('STARTUP-18: a data folder under a plain file stops the start', async () => {
    // A relative base_path starts at the config file's folder, so the config file is the plain file.
    const configText = EXAMPLE_CONFIG_TEXT.replace(
      '\n  base_path: ../data\n',
      '\n  base_path: config.yaml/data\n'
    )
    expect(configText).toMatch(/^  base_path: config\.yaml\/data$/m)
    const backend = await spawnBackend({ configText })

    // The reason is the system's own wording.
    const prefix = escapeRegExp(`Data folder ${path.join(backend.configFile, 'data')} cannot be created: `)
    expectRefusal(backend, new RegExp(`${prefix}\\S.*`))
    expect(fs.statSync(backend.configFile).isFile(), 'the config file is still a file').toBe(true)
  })
})
