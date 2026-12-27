// @vitest-environment node

/** Code rule: no function of src calls itself, alone or in a circle, but the entries of ALLOWED. */

import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const FRONTEND = path.resolve(__dirname, '../..')
const SRC = path.join(FRONTEND, 'src')

const POLLING = 'schedules its next turn, it walks no data'
const RETRY = 'runs again after a failure, it walks no data'
const NO_CALL = 'names itself to stop listening, it never calls itself'
const TYPE_NAME = 'shares its name with a type'
const COMPONENT = 'a component that draws itself, through the React loop'
const FIXED_DEPTH = "the settings of WAVE's own Blocks set the depth"

/** `<path under src>#<name>` of each function that may reach itself, with the reason. */
const ALLOWED: Readonly<Record<string, string>> = {
  'features/reports/api/reports.ts#pollUntilDone': POLLING,
  'features/workbench/hooks/use-catalog-pull.ts#onJob': POLLING,
  'features/workbench/hooks/use-catalog-pull.ts#poll': POLLING,
  'features/workbench/hooks/use-workbench-run/hook.ts#lookAfterWait': POLLING,
  'features/workbench/live/container.tsx#schedule': POLLING,
  'features/workbench/stores/workflow-store.ts#step': POLLING,
  'hooks/use-visible-poll.ts#runTick': POLLING,
  'services/connection-monitor/index.ts#probe': NO_CALL,
  'services/connection-monitor/index.ts#runProbe': POLLING,
  'services/connection-monitor/index.ts#scheduleProbe': POLLING,
  'services/connection-monitor/index.ts#settle': POLLING,
  'services/websocket-client/connection.ts#performConnect': RETRY,
  'services/websocket-client/connection.ts#scheduleReconnect': RETRY,
  'features/workbench/live/use-load-test.ts#applySupportingReads': RETRY,
  'features/workbench/live/use-load-test.ts#loadTestById': RETRY,
  'features/workbench/live/use-load-test.ts#retry': RETRY,
  'features/workbench/live/use-load-test.ts#retryParser': RETRY,
  'features/workbench/live/use-load-test.ts#retrySystemVariables': RETRY,
  'features/workbench/live/use-load-test.ts#retryValidation': RETRY,
  'hooks/use-blocking-reads.ts#runBlockingRead': RETRY,
  'services/api-client/client.ts#applyErrorInterceptors': RETRY,
  'services/api-client/client.ts#attemptRequest': RETRY,
  'services/api-client/client.ts#request': RETRY,
  'services/api-client/client.ts#retryFn': RETRY,
  'components/shared/dialog-resize.tsx#handleMouseUp': NO_CALL,
  'components/shared/variable-bodies/use-resizable-columns.ts#onUp': NO_CALL,
  'features/settings/components/backup-restore-tab/create-backup-section.tsx#interval': NO_CALL,
  'features/settings/components/backup-restore-tab/restore-backup-section.tsx#interval': NO_CALL,
  'features/executions/components/executions-filters.tsx#ExecutionsFilters': TYPE_NAME,
  'features/reports/components/reports-filters.tsx#ReportsFilters': TYPE_NAME,
  'features/artifacts/detail/artifact-tree.tsx#ArtifactTreeNodeRow': COMPONENT,
  'features/workbench/common/config/assertion-builder/assertion-item-row.tsx#AssertionItemRow': COMPONENT,
  'features/workbench/common/config/assertion-builder/group-container.tsx#GroupContainer': COMPONENT,
  'features/workbench/common/element-config/parameters/file-reference-picker-sheet.tsx#ArtifactFolderRow': COMPONENT,
  'features/workbench/common/element-config/parameters/file-reference-picker-sheet.tsx#ArtifactTreeRows': COMPONENT,
  'features/workbench/common/testdata/testdata-tree.tsx#FolderNode': COMPONENT,
  'features/workbench/common/testdata/testdata-tree.tsx#TreeNode': COMPONENT,
  'features/workbench/common/variables/variable-inspect-modal/value-editor-sheet.tsx#ValueEditorSheet': COMPONENT,
  'features/workbench/common/variables/variable-inspect-modal/value-editor-sheet.tsx#renderItemTextEditor': COMPONENT,
  'features/workbench/common/element-config/parameters/parameter-table-types.ts#isParameterVisible': FIXED_DEPTH,
  'features/workbench/common/element-config/parameters/parameter-table-types.ts#matchesCondition': FIXED_DEPTH,
  'features/workbench/common/element-config/parameters/parameter-table-types.ts#unsetFieldDefault': FIXED_DEPTH,
  'features/workbench/common/element-config/parameters/parameter-table-types.ts#visible': FIXED_DEPTH,
}

/** The function an initializer holds, through a wrapping call such as memo() or useCallback(). */
function heldFunction(initializer: ts.Expression | undefined): boolean {
  let held = initializer
  while (held && (ts.isCallExpression(held) || ts.isParenthesizedExpression(held) || ts.isAsExpression(held))) {
    held = ts.isCallExpression(held) ? held.arguments[0] : held.expression
  }
  return held !== undefined && (ts.isArrowFunction(held) || ts.isFunctionExpression(held))
}

/** The name a node gives a function, or undefined when it declares none. */
function functionName(node: ts.Node): ts.Node | undefined {
  if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.body) return node.name
  if (ts.isFunctionExpression(node)) return node.name
  if (ts.isVariableDeclaration(node) || ts.isPropertyDeclaration(node) || ts.isPropertyAssignment(node)) {
    return heldFunction(node.initializer) ? node.name : undefined
  }
  return undefined
}

type Calls = Map<ts.Symbol, Set<ts.Symbol>>

/** Each function with the functions its body names, found by what the name points to. */
function collectCalls(program: ts.Program, files: readonly ts.SourceFile[]): { calls: Calls; keys: Map<ts.Symbol, string> } {
  const checker = program.getTypeChecker()
  const resolve = (symbol: ts.Symbol | undefined) =>
    symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
  const calls: Calls = new Map()
  const keys = new Map<ts.Symbol, string>()
  const walk = (visit: (node: ts.Node, owners: ts.Symbol[]) => ts.Symbol[]) => {
    const stack: Array<[ts.Node, ts.Symbol[]]> = files.map((file) => [file, []])
    for (let top = stack.pop(); top; top = stack.pop()) {
      const owners = visit(top[0], top[1])
      ts.forEachChild(top[0], (child) => {
        stack.push([child, owners])
      })
    }
  }
  walk((node, owners) => {
    const name = functionName(node)
    const symbol = name && resolve(checker.getSymbolAtLocation(name))
    if (symbol) {
      calls.set(symbol, new Set())
      keys.set(symbol, `${path.relative(SRC, node.getSourceFile().fileName)}#${symbol.name}`)
    }
    return owners
  })
  walk((node, owners) => {
    const name = functionName(node)
    if (name) {
      const symbol = resolve(checker.getSymbolAtLocation(name))
      return symbol ? [...owners, symbol] : owners
    }
    if (!ts.isIdentifier(node) || owners.length === 0 || functionName(node.parent) === node) return owners
    const target = resolve(
      ts.isShorthandPropertyAssignment(node.parent)
        ? checker.getShorthandAssignmentValueSymbol(node.parent)
        : checker.getSymbolAtLocation(node),
    )
    if (target && calls.has(target)) {
      calls.get(owners[owners.length - 1])?.add(target)
      if (owners.includes(target)) calls.get(target)?.add(target)
    }
    return owners
  })
  return { calls, keys }
}

/** True when a function reaches itself, directly or through others. */
function reachesItself(start: ts.Symbol, calls: Calls): boolean {
  const seen = new Set<ts.Symbol>()
  const open = [...(calls.get(start) ?? [])]
  for (let next = open.pop(); next; next = open.pop()) {
    if (next === start) return true
    if (seen.has(next)) continue
    seen.add(next)
    open.push(...(calls.get(next) ?? []))
  }
  return false
}

function recursiveFunctions(program: ts.Program): string[] {
  const files = program.getSourceFiles().filter((file) => file.fileName.startsWith(`${SRC}/`))
  const { calls, keys } = collectCalls(program, files)
  const found = [...calls.keys()].filter((symbol) => reachesItself(symbol, calls))
  return [...new Set(found.map((symbol) => keys.get(symbol)!))].sort()
}

/** What breaks the rule: a function off the list, and an entry no function needs. */
function violations(found: readonly string[], allowed: Readonly<Record<string, string>>) {
  return {
    notAllowed: found.filter((key) => !Object.hasOwn(allowed, key)),
    unusedEntries: Object.keys(allowed).filter((key) => !found.includes(key)),
  }
}

/** A program over files held in memory, their names under src. */
function sampleProgram(files: Record<string, string>): ts.Program {
  const options: ts.CompilerOptions = { noLib: true, noResolve: false, module: ts.ModuleKind.ESNext }
  const texts = new Map(Object.entries(files).map(([name, text]) => [path.join(SRC, name), text]))
  const host: ts.CompilerHost = {
    ...ts.createCompilerHost(options),
    fileExists: (name) => texts.has(name),
    readFile: (name) => texts.get(name),
    getSourceFile: (name, target) => {
      const text = texts.get(name)
      return text === undefined ? undefined : ts.createSourceFile(name, text, target, true)
    },
  }
  return ts.createProgram([...texts.keys()], options, host)
}

describe('functions that call themselves', () => {
  it('src holds none but the listed ones, and every listed one', () => {
    const sample = recursiveFunctions(
      sampleProgram({
        'self.ts': 'export function self(n: number): number { return n ? self(n - 1) : 0 }',
        'ping.ts': "import { pong as other } from './pong'\nexport const ping = (n: number): number => other(n)",
        'pong.ts': "import { ping } from './ping'\nexport const pong = (n: number): number => ping(n)",
        'flat.ts': 'const self = 1\nexport function flat(): number { return self }',
      }),
    )
    expect(sample).toEqual(['ping.ts#ping', 'pong.ts#pong', 'self.ts#self'])
    expect(violations(sample, { 'self.ts#self': POLLING, 'gone.ts#gone': POLLING })).toEqual({
      notAllowed: ['ping.ts#ping', 'pong.ts#pong'],
      unusedEntries: ['gone.ts#gone'],
    })

    const config = ts.getParsedCommandLineOfConfigFile(
      path.join(FRONTEND, 'tsconfig.json'),
      {},
      { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (diagnostic) => expect.fail(String(diagnostic.messageText)) },
    )!
    const src = config.fileNames.filter((name) => name.startsWith(`${SRC}/`))
    expect(src.length).toBeGreaterThan(500)
    const found = recursiveFunctions(ts.createProgram(src, config.options))
    expect(violations(found, ALLOWED)).toEqual({ notAllowed: [], unusedEntries: [] })
  }, 120_000)
})
