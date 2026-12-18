import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { signInCommand } from '../../src/main/accounts/sign-in'
import { modelArgs } from '../../src/main/agents/session-title'
import { codexAuthStoreArgs } from '../../src/main/codex/auth-store'
import { codexProbeArgs } from '../../src/main/codex/app-server-rpc'
import type { Platform } from '../../src/shared/platform'

const OVERRIDE = ['-c', 'cli_auth_credentials_store="file"']
const SRC_MAIN = fileURLToPath(new URL('../../src/main/', import.meta.url))

function overrideAt(argv: readonly string[]): number[] {
  return argv.flatMap((arg, at) => (arg === OVERRIDE[1] && argv[at - 1] === '-c' ? [at - 1] : []))
}

it('only Windows moves the Codex sign-in to the file store', () => {
  expect(codexAuthStoreArgs('windows')).toEqual(OVERRIDE)
  expect(codexAuthStoreArgs('mac')).toEqual([])
})

// The signed-in check, the session wrapper and the guard are pinned in login.test.ts and
// guards/decide.test.ts.
describe.each([
  {
    path: 'sign-in',
    argv: (on: Platform) => signInCommand('codex', '/a', on).args,
    before: 'login'
  },
  { path: 'app-server reads', argv: codexProbeArgs, before: 'app-server' },
  {
    path: 'titles and the limit window',
    argv: (on: Platform) => modelArgs('codex', 'm', 'P', on),
    before: '--'
  }
])('$path', ({ argv, before }) => {
  it('Windows carries the file-store override once, ahead of its subcommand or prompt', () => {
    const windows = argv('windows')
    const found = overrideAt(windows)
    expect(found).toHaveLength(1)
    expect(found[0]).toBeLessThan(windows.indexOf(before))
  })

  it('macOS has no override', () => {
    expect(overrideAt(argv('mac'))).toEqual([])
  })
})

// How many times each file names a Codex subcommand as a literal, and why. A new literal, in a new
// file or a listed one, fails here until its launch carries codexAuthStoreArgs and the count moves.
const CODEX_LITERALS: Record<string, { count: number; why: string }> = {
  'accounts/sign-in.ts': { count: 4, why: 'Codex sign-in; the others are gh, Claude and Grok' },
  'accounts/cli.ts': { count: 3, why: 'Codex signed-in check; the others are a gh login field' },
  'codex/app-server-rpc.ts': { count: 1, why: 'app-server reads' },
  'agents/session-title.ts': { count: 1, why: 'titles and the limit window' },
  'guards/decide.ts': { count: 1, why: 'the Codex wrapper' },
  'codex/thread-delete.ts': { count: 1, why: 'not a start: a thread source kind' },
  'guards/gh-rules.ts': { count: 1, why: 'not Codex: gh subcommands' },
  'orchestrator/test-command.ts': { count: 2, why: 'not Codex: npm exec' },
  'store.ts': { count: 1, why: 'not Codex: a column name' }
}

async function sourceFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true })
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
    .map((entry) => join(entry.parentPath, entry.name))
}

it('every Codex subcommand literal in main is a known launch path', async () => {
  const counts: Record<string, number> = {}
  for (const file of await sourceFiles(SRC_MAIN)) {
    const found = (await readFile(file, 'utf8')).match(/['"`](login|exec|app-server)['"`]/g)
    if (found) counts[relative(SRC_MAIN, file)] = found.length
  }
  expect(counts).toEqual(
    Object.fromEntries(Object.entries(CODEX_LITERALS).map(([file, { count }]) => [file, count]))
  )
})
