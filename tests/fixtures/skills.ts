import { mkdtempSync, rmSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished } from 'vitest'
import { hashSkillFolder } from '../../src/main/skills/content-hash'
import { writeLibraryIndex, type LibraryEntry } from '../../src/main/skills/library-index'
import { runGit, type GitSkillRunner } from '../../src/main/skills/sources/git'
import type { SkillsTarget } from '../../src/shared/types'

export function tempRoot(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), `${prefix}-`))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  return root
}

export function skillMarkdown(name: string, description = 'Test', body?: string): string {
  const front = `---\nname: ${name}\ndescription: ${description}\n---`
  return body === undefined ? front : `${front}\n${body}`
}

export async function writeSkill(
  folder: string,
  name: string,
  description?: string,
  body?: string
): Promise<void> {
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'SKILL.md'), skillMarkdown(name, description, body))
}

type SeedEntry = Partial<LibraryEntry> & { description?: string; body?: string }

export async function seedLibrary(
  library: string,
  names: string[],
  { description, body, ...entry }: SeedEntry = {}
): Promise<void> {
  const skills: Record<string, LibraryEntry> = {}
  for (const name of names) {
    await writeSkill(join(library, name), name, description, body)
    skills[name] = {
      source: { kind: 'folder', path: '/source' },
      hash: await hashSkillFolder(join(library, name)),
      tags: [],
      addedAt: 'today',
      ...entry
    }
  }
  await writeLibraryIndex(library, { version: 1, skills })
}

export function target(
  id: string,
  vendor: SkillsTarget['vendor'],
  skillsDir: string,
  states: SkillsTarget['states'] = {},
  foreign: SkillsTarget['foreign'] = []
): SkillsTarget {
  return { id, vendor, skillsDir, states, links: {}, foreign, suites: [], synced: [], legacy: [] }
}

export const BACKUP_URL = 'git@example.com:owner/skills.git'

export interface BackupRemote {
  remote: string
  env: NodeJS.ProcessEnv
  viaRemote: (args: string[]) => string[]
  remoteGit: GitSkillRunner
}

export async function backupRemote(root: string): Promise<BackupRemote> {
  const remote = join(root, 'remote.git')
  const env = {
    PATH: process.env.PATH,
    HOME: root,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@users.noreply.github.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@users.noreply.github.com'
  }
  await runGit(['init', '--bare', remote], { cwd: root, env, timeout: 3000 })
  const viaRemote = (args: string[]): string[] => [
    '-c',
    `url.${remote}.insteadOf=${BACKUP_URL}`,
    ...args
  ]
  return { remote, env, viaRemote, remoteGit: (args, options) => runGit(viaRemote(args), options) }
}

export const OLD_SHAPE_SCOPES = [
  {
    scope: { kind: 'base' },
    label: 'Base',
    targets: [{ id: 'base:claude', vendor: 'claude', skillsDir: '/s', states: {}, foreign: [] }]
  }
]
