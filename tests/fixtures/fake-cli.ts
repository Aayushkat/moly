import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { CliCommand } from '../../src/main/agents/cli-command'
import { afterAll } from 'vitest'
import { fakeBin } from './fake-launchers'
import { onWindows } from './platform'

/** What findCli resolves the fake `name` in `bin` to, as fakeBin wrote it. */
export function fakeCommand(bin: string, name: string): CliCommand {
  return onWindows
    ? { command: process.execPath, args: [join(bin, `${name}.cjs`)] }
    : { command: join(bin, name), args: [] }
}

export const ECHO_CLI = resolve('tests/fixtures/echo-cli.mjs')

// The checked-in fakes are extensionless Node programs PATH finds on macOS; Windows gets launchers.
async function fixtureFolder(folder: string, names: string[]): Promise<string> {
  const dir = resolve('tests/fixtures', folder)
  if (!onWindows) return dir
  const fakes = Object.fromEntries(names.map((name) => [name, join(dir, name)]))
  const parent = await mkdtemp(join(tmpdir(), `moly-${folder}-`))
  afterAll(() => rm(parent, { recursive: true, force: true }))
  return fakeBin(join(parent, folder), fakes)
}

/** tests/fixtures/stub-bin: gh, claude and codex. */
export const STUB_BIN = await fixtureFolder('stub-bin', ['gh', 'claude', 'codex'])
/** tests/fixtures/bin: claude, codex, gh and grok. */
export const FIXTURE_BIN = await fixtureFolder('bin', ['claude', 'codex', 'gh', 'grok'])
