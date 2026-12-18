import { appendFile, chmod, mkdir, readFile, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { AiAccount, SkillsSnapshot } from '../../src/shared/types'
import { fileFailed } from '../../src/main/errno'
import {
  claudeHistoryRoots,
  installedSkillNames,
  skillUsageReader
} from '../../src/main/skills/usage'
import { target, tempRoot } from '../fixtures/skills'
import { linkFolder } from '../fixtures/fs'

vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))
afterEach(() => vi.unstubAllEnvs())

const text = (line: object): string => `${JSON.stringify(line)}\n`
const INSTALLED: ReadonlySet<string> = new Set(['tdd', 'review'])
const NOW = new Date(2026, 10, 15, 18)
const at = (daysAgo: number, hour = 12): string =>
  new Date(2026, 10, 15 - daysAgo, hour).toISOString()

interface Call {
  id: string
  skill: string
  at: string
  cwd?: string
}

function assistantLine({ id, skill, at, cwd = '/work/app' }: Call): string {
  return JSON.stringify({
    parentUuid: 'p-1',
    isSidechain: false,
    type: 'assistant',
    cwd,
    sessionId: 's-1',
    timestamp: at,
    message: {
      role: 'assistant',
      content: [
        { type: 'text', text: 'PRIVATE-MESSAGE-TEXT' },
        { type: 'tool_use', id, name: 'Skill', input: { skill, args: 'PRIVATE-SKILL-ARGS' } }
      ]
    }
  })
}

function transcript(...calls: Call[]): string {
  return calls.map((call) => `${assistantLine(call)}\n`).join('')
}

async function writeTranscript(path: string, text: string): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(path, text)
}

function setup(roots?: string[]): {
  root: string
  projects: string
  indexFile: string
  reader: ReturnType<typeof skillUsageReader>
} {
  const root = tempRoot('skills-usage')
  const projects = join(root, 'claude', 'projects')
  const indexFile = join(root, 'user-data', 'skills-usage.json')
  const reader = skillUsageReader({
    file: () => indexFile,
    sources: () => roots ?? [projects],
    installed: async () => INSTALLED,
    now: () => NOW
  })
  return { root, projects, indexFile, reader }
}

it('reads every Claude history folder and drops the plugin prefix as the pack hint', async () => {
  const root = tempRoot('skills-usage-roots')
  vi.stubEnv('MOLY_CLAUDE_BASE', join(root, 'claude'))
  const account = (id: string, vendor: AiAccount['vendor']): AiAccount => ({
    id,
    vendor,
    label: id,
    configDir: join(root, 'accounts', id),
    email: null,
    createdAt: at(0)
  })
  const roots = claudeHistoryRoots({
    aiAccounts: [account('work', 'claude'), account('codex', 'codex')]
  })
  expect(roots).toEqual([
    join(root, 'claude', 'projects'),
    join(root, 'accounts', 'work', 'projects')
  ])
  await writeTranscript(
    join(roots[0], '-work-app', 's-1.jsonl'),
    transcript({ id: 'toolu_1', skill: 'helpers:status-report', at: at(1) })
  )
  await writeTranscript(
    join(roots[1], '-work-site', 's-2.jsonl'),
    transcript({ id: 'toolu_2', skill: 'tdd', at: at(2), cwd: '/work/site' })
  )
  await writeTranscript(
    join(root, 'accounts', 'codex', 'projects', '-work', 's-3.jsonl'),
    transcript({ id: 'toolu_3', skill: 'ignored', at: at(1) })
  )
  const { reader } = setup(roots)
  const usage = await reader.refresh()
  expect(usage.skills).toEqual([
    { name: 'status-report', pack: 'helpers', calls: 1, lastCall: at(1) },
    { name: 'tdd', calls: 1, lastCall: at(2) }
  ])
})

it('reads a history folder linked from an account once', async () => {
  const { root, projects, indexFile } = setup()
  const linked = join(root, 'account', 'projects')
  await writeTranscript(
    join(projects, '-work-app', 's-1.jsonl'),
    transcript({ id: 'toolu_1', skill: 'tdd', at: at(1) })
  )
  await mkdir(join(linked, '..'), { recursive: true })
  await linkFolder(projects, linked)
  const reader = skillUsageReader({
    file: () => indexFile,
    sources: () => [projects, linked, join(root, 'missing', 'projects')],
    installed: async () => INSTALLED,
    now: () => NOW
  })
  await reader.refresh()
  const index: { files: Record<string, unknown> } = JSON.parse(await readFile(indexFile, 'utf8'))
  expect(Object.keys(index.files)).toHaveLength(1)
})

it('counts a call copied into a subagent transcript once', async () => {
  const { projects, reader } = setup()
  const call = { id: 'toolu_1', skill: 'review', at: at(0) }
  await writeTranscript(join(projects, '-work-app', 's-1.jsonl'), transcript(call))
  await writeTranscript(
    join(projects, '-work-app', 's-1', 'subagents', 'agent-a1.jsonl'),
    transcript(call, { id: 'toolu_2', skill: 'review', at: at(0, 13) })
  )
  const usage = await reader.refresh()
  expect(usage.skills).toEqual([{ name: 'review', calls: 2, lastCall: at(0, 13) }])
})

it('counts a skill read by a subagent after the session ran it once', async () => {
  const { projects, reader } = setup()
  const meta = { cwd: '/work/app', sessionId: 's-1' }
  await writeTranscript(
    join(projects, '-work-app', 's-1.jsonl'),
    transcript({ id: 't1', skill: 'tdd', at: at(0, 9) }) +
      text({
        type: 'user',
        uuid: 'u2',
        ...meta,
        timestamp: at(0, 12),
        message: { role: 'user', content: 'thanks' }
      })
  )
  await writeTranscript(
    join(projects, '-work-app', 's-1', 'subagents', 'agent-a1.jsonl'),
    text({
      type: 'user',
      uuid: 'u9',
      isSidechain: true,
      ...meta,
      timestamp: at(0, 10),
      message: { role: 'user', content: 'do the task' }
    }) +
      text({
        type: 'assistant',
        isSidechain: true,
        ...meta,
        timestamp: at(0, 11),
        message: {
          content: [
            {
              type: 'tool_use',
              id: 'r1',
              name: 'Read',
              input: { file_path: '/h/skills/tdd/SKILL.md' }
            }
          ]
        }
      })
  )
  expect((await reader.refresh()).skills).toEqual([{ name: 'tdd', calls: 1, lastCall: at(0, 9) }])
})

it('keeps an index of read files in user data and reads only new or grown files', async () => {
  const { projects, indexFile, reader } = setup()
  const steady = join(projects, '-work-app', 'steady.jsonl')
  const growing = join(projects, '-work-app', 'growing.jsonl')
  await writeTranscript(steady, transcript({ id: 's1', skill: 'alpha', at: at(1) }))
  await writeTranscript(
    growing,
    `${transcript({ id: 'g1', skill: 'gamma', at: at(1) })}${assistantLine({ id: 'g2', skill: 'delta', at: at(0) }).slice(0, 40)}`
  )
  expect(await reader.cached()).toBeNull()
  const first = await reader.refresh()
  expect(first.skills.map(({ name }) => name).sort()).toEqual(['alpha', 'gamma'])

  const index: { files: Record<string, unknown> } = JSON.parse(await readFile(indexFile, 'utf8'))
  expect(index.files[steady]).toEqual({
    size: (await stat(steady)).size,
    mtimeMs: (await stat(steady)).mtimeMs,
    project: '/work/app',
    runs: [{ name: 'alpha', from: Date.parse(at(1)) }]
  })

  // Same length and mtime: a reader that re-read the file would see "omega" instead of "alpha".
  const steadyTime = await stat(steady)
  await writeFile(steady, transcript({ id: 's1', skill: 'omega', at: at(1) }))
  await utimes(steady, steadyTime.atime, steadyTime.mtime)
  // Rewriting the read part of the grown file shows that only the bytes after it are read.
  const head = transcript({ id: 'g1', skill: 'gamma', at: at(1) })
  await writeFile(
    growing,
    `${head.replace('gamma', 'sigma')}${assistantLine({ id: 'g2', skill: 'delta', at: at(0) })}\n`
  )
  await appendFile(growing, transcript({ id: 'g3', skill: 'gamma', at: at(0) }))
  const second = await reader.refresh()
  expect(second.skills).toEqual([
    { name: 'gamma', calls: 2, lastCall: at(0) },
    { name: 'alpha', calls: 1, lastCall: at(1) },
    { name: 'delta', calls: 1, lastCall: at(0) }
  ])
  expect(await reader.cached()).toEqual(second)
})

it('reads a file again from the start when it shrinks', async () => {
  const { projects, reader } = setup()
  const path = join(projects, '-work-app', 's-1.jsonl')
  await writeTranscript(
    path,
    transcript({ id: 'a', skill: 'alpha', at: at(1) }, { id: 'b', skill: 'beta', at: at(1) })
  )
  await reader.refresh()
  await writeFile(path, transcript({ id: 'c', skill: 'gamma', at: at(0) }))
  const usage = await reader.refresh()
  expect(usage.skills.map(({ name }) => name).sort()).toEqual(['alpha', 'beta', 'gamma'])
})

it('joins a running read instead of starting another', async () => {
  const { projects, reader } = setup()
  await writeTranscript(
    join(projects, '-work-app', 's-1.jsonl'),
    transcript({ id: 'a', skill: 'alpha', at: at(1) })
  )
  const first = reader.refresh()
  expect(reader.refresh()).toBe(first)
  await first
})

it('keeps only skill names, ids, timestamps and project folders', async () => {
  const { projects, indexFile, reader } = setup()
  await writeTranscript(
    join(projects, '-work-app', 's-1.jsonl'),
    transcript({ id: 'toolu_1', skill: 'helpers:status-report', at: at(0) })
  )
  const usage = await reader.refresh()
  const saved = await readFile(indexFile, 'utf8')
  for (const text of [saved, JSON.stringify(usage)]) expect(text).not.toContain('PRIVATE')
  const index: { calls: unknown[] } = JSON.parse(saved)
  expect(index.calls).toEqual([
    {
      id: 'toolu_1',
      name: 'status-report',
      pack: 'helpers',
      at: at(0),
      project: '/work/app'
    }
  ])
})

it('counts every call of a session under the folder it ran in, across reads', async () => {
  const { projects, reader } = setup()
  const path = join(projects, '-work-app', 's-1.jsonl')
  await writeTranscript(
    path,
    `${JSON.stringify({ type: 'summary' })}\n${transcript({ id: 'a', skill: 'alpha', at: at(1) })}`
  )
  await reader.refresh()
  const noCwd = JSON.parse(assistantLine({ id: 'c', skill: 'gamma', at: at(0) }))
  delete noCwd.cwd
  await appendFile(
    path,
    `${transcript({ id: 'b', skill: 'beta', at: at(0), cwd: '/work/app/sub' })}${JSON.stringify(noCwd)}\n`
  )
  const usage = await reader.refresh()
  expect(usage.projects).toEqual([{ path: '/work/app', calls: 3 }])
})

it('names the transcript it could not read', async () => {
  const { projects, reader } = setup()
  const path = join(projects, '-work-app', 's-1.jsonl')
  await writeTranscript(path, transcript({ id: 'a', skill: 'alpha', at: at(1) }))
  await chmod(path, 0o000)
  const error = Object.assign(new Error('denied'), { code: 'EACCES' })
  await expect(reader.refresh()).rejects.toThrow(fileFailed(path, error).message)
})

const MIB = 1 << 20

it('reads a 40 MiB line and the skill call after it within a small buffer budget', async () => {
  const { projects, reader } = setup()
  await writeTranscript(
    join(projects, '-work-app', 's-1.jsonl'),
    `${JSON.stringify({ type: 'user', blob: 'x'.repeat(40 * MIB) })}\n` +
      transcript({ id: 'a', skill: 'alpha', at: at(1) })
  )
  let allocated = 0
  const count = <T extends Buffer>(buffer: T): T => {
    allocated += buffer.length
    return buffer
  }
  const alloc = Buffer.alloc.bind(Buffer)
  const concat = Buffer.concat.bind(Buffer)
  const from = Buffer.from.bind(Buffer) as (value: Uint8Array) => Buffer<ArrayBuffer>
  vi.spyOn(Buffer, 'alloc').mockImplementation((...args) => count(alloc(...args)))
  vi.spyOn(Buffer, 'concat').mockImplementation((...args) => count(concat(...args)))
  vi.spyOn(Buffer, 'from').mockImplementation((value) => count(from(value as Uint8Array)))
  let usage
  try {
    usage = await reader.refresh()
  } finally {
    vi.restoreAllMocks()
  }
  expect(usage.skills.map(({ name }) => name)).toEqual(['alpha'])
  expect(allocated).toBeLessThan(64 * MIB)
})

it('passes over a line longer than 16 MiB, even one carrying a skill call', async () => {
  const { projects, reader } = setup()
  const call = JSON.parse(assistantLine({ id: 'big', skill: 'huge', at: at(1) }))
  call.padding = 'x'.repeat(17 * MIB)
  await writeTranscript(
    join(projects, '-work-app', 's-1.jsonl'),
    `${JSON.stringify(call)}\n${transcript({ id: 'a', skill: 'alpha', at: at(1) })}`
  )
  const usage = await reader.refresh()
  expect(usage.skills.map(({ name }) => name)).toEqual(['alpha'])
})

it('counts a skill call on a line that crosses read chunks', async () => {
  const { projects, reader } = setup()
  const call = JSON.parse(assistantLine({ id: 'wide', skill: 'wide', at: at(1) }))
  call.padding = 'x'.repeat(2 * MIB + 123)
  await writeTranscript(join(projects, '-work-app', 's-1.jsonl'), `${JSON.stringify(call)}\n`)
  const usage = await reader.refresh()
  expect(usage.skills.map(({ name }) => name)).toEqual(['wide'])
})

it('counts commands and SKILL.md reads from a transcript and keeps only names in the index', async () => {
  const { projects, indexFile, reader } = setup()
  const meta = { cwd: '/work/app', sessionId: 's-1' }
  const readSkill = (id: string, skill: string, when: string): string =>
    text({
      type: 'assistant',
      ...meta,
      timestamp: when,
      message: {
        content: [
          {
            type: 'tool_use',
            id,
            name: 'Read',
            input: { file_path: `/h/skills/${skill}/SKILL.md` }
          }
        ]
      }
    })
  const user = (uuid: string, content: string, when: string): string =>
    text({ type: 'user', uuid, ...meta, timestamp: when, message: { role: 'user', content } })
  const command = (name: string): string =>
    `<command-name>/${name}</command-name><command-args>PRIVATE-ARGS</command-args>`
  await writeTranscript(
    join(projects, '-work-app', 's-1.jsonl'),
    user('u1', command('tdd'), at(2)) +
      readSkill('r1', 'tdd', at(2, 13)) +
      user('u2', command('clear'), at(2, 14)) +
      readSkill('r2', 'review', at(1)) +
      readSkill('r3', 'review', at(1, 13))
  )
  const usage = await reader.refresh()
  expect(usage.skills).toEqual([
    { name: 'review', calls: 1, lastCall: at(1) },
    { name: 'tdd', calls: 1, lastCall: at(2) }
  ])
  const stored = await readFile(indexFile, 'utf8')
  expect(stored).not.toContain('PRIVATE-ARGS')
  expect(stored).not.toContain('/h/skills')
})

it('counts a command and a Bash read copied into a subagent transcript once', async () => {
  const { projects, reader } = setup()
  const meta = { cwd: '/work/app', sessionId: 's-1' }
  const lines =
    text({
      type: 'user',
      uuid: 'u1',
      ...meta,
      timestamp: at(1),
      message: { role: 'user', content: '<command-name>/tdd</command-name>' }
    }) +
    text({
      type: 'assistant',
      ...meta,
      timestamp: at(0),
      message: {
        content: [
          {
            type: 'tool_use',
            id: 'b1',
            name: 'Bash',
            input: { command: 'cat /h/skills/review/SKILL.md' }
          }
        ]
      }
    })
  await writeTranscript(join(projects, '-work-app', 's-1.jsonl'), lines)
  await writeTranscript(join(projects, '-work-app', 's-1', 'subagents', 'agent-a1.jsonl'), lines)
  expect((await reader.refresh()).skills).toEqual([
    { name: 'review', calls: 1, lastCall: at(0) },
    { name: 'tdd', calls: 1, lastCall: at(1) }
  ])
})

it('lists library, pack and foreign skills as installed names', () => {
  const snapshot: SkillsSnapshot = {
    presets: [],
    packErrors: [],
    skills: [{ name: 'lib', description: '', tags: [], source: { kind: 'folder', path: '/a' } }],
    packs: [
      {
        id: 'p',
        kind: 'single',
        name: 'P',
        source: '/p',
        size: 0,
        oldVersionsSize: 0,
        skills: [{ name: 'packed', description: '' }]
      }
    ],
    scopes: [
      {
        id: 's',
        label: 'S',
        targets: [
          target('t', 'claude', '/t', {}, [
            { name: 'outside', description: '', path: '/t/outside' }
          ])
        ]
      }
    ]
  } as unknown as SkillsSnapshot
  expect([...installedSkillNames(snapshot)].sort()).toEqual(['lib', 'outside', 'packed'])
})

it('keeps a call from being counted twice when a read comes in a later refresh', async () => {
  const { projects, reader } = setup()
  const path = join(projects, '-work-app', 's-1.jsonl')
  await writeTranscript(path, transcript({ id: 't1', skill: 'tdd', at: at(1) }))
  await reader.refresh()
  await appendFile(
    path,
    `${JSON.stringify({
      type: 'assistant',
      timestamp: at(1, 13),
      message: {
        content: [
          {
            type: 'tool_use',
            id: 'r1',
            name: 'Read',
            input: { file_path: '/h/skills/tdd/SKILL.md' }
          }
        ]
      }
    })}\n`
  )
  expect((await reader.refresh()).skills).toEqual([{ name: 'tdd', calls: 1, lastCall: at(1) }])
})

it('reads history again when the index was written by an older version', async () => {
  const { projects, indexFile, reader } = setup()
  await writeTranscript(
    join(projects, '-work-app', 's-1.jsonl'),
    transcript({ id: 't1', skill: 'tdd', at: at(1) })
  )
  await reader.refresh()
  const index = JSON.parse(await readFile(indexFile, 'utf8'))
  await writeFile(indexFile, JSON.stringify({ ...index, version: 3, calls: [] }))
  expect(await reader.cached()).toBeNull()
  expect((await reader.refresh()).skills).toHaveLength(1)
})
