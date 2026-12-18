import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { collectFacts, type CollectDeps } from '../../../src/main/diagnostics/collect'
import { exportDiagnostics } from '../../../src/main/diagnostics/export'
import type { ProgramFact } from '../../../src/main/diagnostics/facts'
import { REDACTED } from '../../../src/main/diagnostics/redact'
import { shimFileNames } from '../../../src/main/finish/git-hooks'
import { extractSkillZip } from '../../../src/main/skills/sources/zip'
import { t } from '../../../src/renderer/src/strings/t'

// Made up in the Linear key shape; assembled so no literal looks like a real key.
const PLANTED = `lin_api_${'Fake0'.repeat(8)}`
const STATE_MARK = 'state-json-content'

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, link: vi.fn(actual.link) }
})

let root: string
let userData: string
let shimsDir: string
let downloads: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'moly-diagnostics-test-'))
  userData = join(root, 'user-data')
  shimsDir = join(root, 'shims')
  downloads = join(root, 'Downloads')
  for (const folder of [userData, shimsDir, downloads]) await mkdir(folder)
  await writeFile(join(userData, 'exit.log'), `2026-12-01 quit, key ${PLANTED}\n`)
  await writeFile(join(userData, 'start.log'), 'claude started\n')
  await writeFile(join(userData, 'state.json'), `{"mark": "${STATE_MARK}"}`)
  await writeFile(join(userData, 'other.log'), `other ${STATE_MARK}`)
  await symlink(join(userData, 'state.json'), join(userData, 'restart-problems.jsonl'))
  await writeFile(join(shimsDir, 'gh'), '#!/bin/sh\nexec policy gh "$@"\n')
  await writeFile(join(shimsDir, 'gh.cmd'), '@echo off\r\npolicy gh %*\r\n')
  await writeFile(join(shimsDir, 'notes.txt'), `note ${PLANTED} ${STATE_MARK}`)
})

afterEach(async () => {
  vi.useRealTimers()
  await chmod(downloads, 0o700)
  await rm(root, { recursive: true, force: true })
})

function deps(findProgram: CollectDeps['findProgram']): CollectDeps & {
  downloads: string
  tempDir: string
} {
  return {
    platform: 'windows',
    build: {
      version: '0.1.0',
      builtAt: '2026-11-30T09:00:00.000Z',
      commit: 'abc',
      packaged: false,
      electron: '39.0.0',
      chrome: '142.0.0',
      node: '22.0.0'
    },
    system: () => ({
      osVersion: 'test',
      arch: 'x64',
      locale: 'en-US',
      memoryMb: 8192,
      displays: [],
      executable: 'C:\\Moly Lab\\Moly Lab.exe',
      userData,
      molyHome: root,
      worktreeRoot: root
    }),
    resolveEnv: async () => ({ PATH: `C:\\Windows;C:\\${PLANTED}`, PATHEXT: '.EXE;.CMD' }),
    findProgram,
    findGitBash: async () => ({ bash: 'C:\\Program Files\\Git\\bin\\bash.exe', error: null }),
    shimsDir,
    shimNames: shimFileNames('windows'),
    userData,
    now: () => new Date(2026, 11, 1, 9, 5, 7),
    downloads,
    tempDir: root
  }
}

const program = (name: ProgramFact['name'], fields: Partial<ProgramFact>): ProgramFact => ({
  name,
  command: null,
  args: [],
  version: null,
  error: null,
  ...fields
})

const findProgram: CollectDeps['findProgram'] = async (name) => {
  if (name === 'claude')
    return program(name, {
      command: 'C:\\node.exe',
      args: ['C:\\claude\\cli.js'],
      version: '2.1.0'
    })
  if (name === 'codex') return program(name, { error: 'codex at C:\\codex.cmd is a launcher' })
  if (name === 'grok') throw new Error('grok lookup broke')
  return program(name, { error: `${name} not found on PATH` })
}

async function unpack(archive: string): Promise<Map<string, string>> {
  const out = join(root, 'unpacked')
  await extractSkillZip(archive, out)
  const files = new Map<string, string>()
  for (const entry of await readdir(out, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    files.set(relative(out, path).split('\\').join('/'), await readFile(path, 'utf8'))
  }
  return files
}

it('writes an allow-listed, redacted zip into Downloads', async () => {
  const archive = await exportDiagnostics(deps(findProgram))
  expect(archive).toBe(join(downloads, 'moly-lab-diagnostics-20261201-090507.zip'))
  expect(await readdir(downloads)).toEqual(['moly-lab-diagnostics-20261201-090507.zip'])
  const files = await unpack(archive)
  expect([...files.keys()].sort()).toEqual(
    [
      'README.txt',
      'build.json',
      'system.json',
      'environment.json',
      'programs.json',
      'shims/listing.json',
      'shims/gh',
      'shims/gh.cmd',
      'logs/listing.json',
      'logs/exit.log',
      'logs/start.log'
    ]
      .map((name) => `moly-lab-diagnostics/${name}`)
      .sort()
  )
  const all = [...files.values()].join('\n')
  expect(all).not.toContain(PLANTED)
  expect(all).not.toContain(STATE_MARK)
  expect(files.get('moly-lab-diagnostics/logs/exit.log')).toBe(`2026-12-01 quit, key ${REDACTED}\n`)
  expect(files.get('moly-lab-diagnostics/shims/gh.cmd')).toBe('@echo off\r\npolicy gh %*\r\n')
  expect(files.get('moly-lab-diagnostics/shims/listing.json')).toContain('"notes.txt"')

  const { programs } = JSON.parse(files.get('moly-lab-diagnostics/programs.json') ?? '') as {
    programs: ProgramFact[]
  }
  expect(programs.find(({ name }) => name === 'claude')).toMatchObject({
    command: 'C:\\node.exe',
    args: ['C:\\claude\\cli.js'],
    version: '2.1.0'
  })
  expect(programs.find(({ name }) => name === 'codex')?.error).toContain('launcher')
  expect(programs.find(({ name }) => name === 'grok')?.error).toBe('grok lookup broke')

  const logs = JSON.parse(files.get('moly-lab-diagnostics/logs/listing.json') ?? '') as {
    name: string
    present: boolean
    error: string | null
  }[]
  const linked = logs.find(({ name }) => name === 'restart-problems.jsonl')
  expect(linked?.present).toBe(false)
  expect(linked?.error).toMatch(/ELOOP|link/)
})

it('keeps an earlier zip saved in the same second under its name', async () => {
  const first = await exportDiagnostics(deps(findProgram))
  const second = await exportDiagnostics(deps(findProgram))
  expect(second).toBe(join(downloads, 'moly-lab-diagnostics-20261201-090507-2.zip'))
  expect((await readdir(downloads)).sort()).toEqual(
    [first, second].map((path) => relative(downloads, path)).sort()
  )
})

it('copies the zip under its name where the Downloads drive has no hard links', async () => {
  const unsupported = Object.assign(new Error('link not supported'), { code: 'ENOTSUP' })
  vi.mocked(link).mockRejectedValueOnce(unsupported).mockRejectedValueOnce(unsupported)
  const first = await exportDiagnostics(deps(findProgram))
  const second = await exportDiagnostics(deps(findProgram))
  expect(second).toBe(join(downloads, 'moly-lab-diagnostics-20261201-090507-2.zip'))
  expect((await readdir(downloads)).sort()).toEqual(
    [first, second].map((path) => relative(downloads, path)).sort()
  )
  expect((await unpack(first)).has('moly-lab-diagnostics/README.txt')).toBe(true)
})

it('keeps only the end of a long log, from a line start', async () => {
  const line = `${'x'.repeat(99)}\n`
  await writeFile(join(userData, 'start.log'), `first\n${line.repeat(22_000)}`)
  const files = await unpack(await exportDiagnostics(deps(findProgram)))
  const kept = files.get('moly-lab-diagnostics/logs/start.log') ?? ''
  expect(kept.startsWith('x')).toBe(true)
  expect(kept.length).toBeLessThanOrEqual(2 * 1024 * 1024)
  expect(kept).not.toContain('first')
})

it('rejects with the folder and leaves nothing behind when Downloads is not writable', async () => {
  await chmod(downloads, 0o500)
  await expect(exportDiagnostics(deps(findProgram))).rejects.toThrow(
    t('diagnostics.failed', { folder: downloads, reason: '' })
  )
  expect(await readdir(downloads)).toEqual([])
  expect((await readdir(root)).filter((name) => name.startsWith('moly-lab-diagnostics'))).toEqual(
    []
  )
})

it('records a lookup still running at the deadline as timed out and finishes the rest', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  const hanging: CollectDeps['findProgram'] = (name) =>
    name === 'gh' ? new Promise(() => {}) : findProgram(name, {})
  const collecting = collectFacts(deps(hanging))
  await vi.advanceTimersByTimeAsync(20_000)
  const facts = await collecting
  expect(facts.programs.find(({ name }) => name === 'gh')?.error).toBe(t('diagnostics.timedOut'))
  expect(facts.programs.find(({ name }) => name === 'claude')?.version).toBe('2.1.0')
})
