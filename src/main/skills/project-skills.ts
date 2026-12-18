import { lstat, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { stringify } from 'yaml'
import { PROJECT_SKILL_FOLDERS, SKILL_FILE } from '../../shared/project-skills'
import type { AgentKind, ForeignSkill, ProjectSkill, Session, Task } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { atPath, unlessCode } from '../errno'
import { git, listBranches } from '../git'
import { SKILL_MARKERS } from './discover'
import { readForeignSkills } from './foreign-skills'
import { validateSkillName } from './placement'
import { checkSkillFormat, SkillFormatRefusal } from './skill-format'
import { splitLines } from '../../shared/lines'

export interface SkillFolderFacts {
  name: string
  description: string
  added: { commit: string; at: string } | null
  modifiedAt: string
}

export interface TaskSkillFacts {
  id: string
  title: string
  branch: string
  sessions: readonly { agent: AgentKind; createdAt: string }[]
  commits: ReadonlySet<string>
  skills: SkillFolderFacts[]
}

const byName = (a: { name: string }, b: { name: string }): number => a.name.localeCompare(b.name)

// The session of a task that was running when a skill was added wrote it.
function writer(task: TaskSkillFacts, at: string): AgentKind | null {
  const time = Date.parse(at)
  const started = task.sessions.filter((session) => Date.parse(session.createdAt) <= time)
  return (started.at(-1) ?? task.sessions[0])?.agent ?? null
}

const authorOf = (task: TaskSkillFacts, at: string): ProjectSkill['by'] => ({
  kind: 'task',
  agent: writer(task, at),
  task: task.title
})

// A skill in the checkout was added by an agent when the commit that added it was made on a task's
// branch; a skill committed only on a task's branch belongs to that task until it merges.
export function projectSkillList(
  repo: readonly SkillFolderFacts[],
  tasks: readonly TaskSkillFacts[]
): ProjectSkill[] {
  const inRepo = new Set(repo.map((skill) => skill.name))
  return [
    ...[...repo].sort(byName).map((skill): ProjectSkill => {
      const added = skill.added
      const task = added && tasks.find((candidate) => candidate.commits.has(added.commit))
      return {
        name: skill.name,
        description: skill.description,
        by: task ? authorOf(task, added.at) : { kind: 'you' },
        at: added?.at ?? skill.modifiedAt,
        branch: null,
        taskId: null
      }
    }),
    ...tasks
      .flatMap((task) =>
        task.skills.flatMap(({ name, description, added }): ProjectSkill[] =>
          added && !inRepo.has(name)
            ? [
                {
                  name,
                  description,
                  by: authorOf(task, added.at),
                  at: added.at,
                  branch: task.branch,
                  taskId: task.id
                }
              ]
            : []
        )
      )
      .sort(byName)
  ]
}

async function modifiedAt(folder: string): Promise<string> {
  for (const marker of SKILL_MARKERS) {
    const file = join(folder, marker)
    const info = await atPath(file, unlessCode('ENOENT', null, lstat(file)))
    if (info) return info.mtime.toISOString()
  }
  return (await atPath(folder, lstat(folder))).mtime.toISOString()
}

// Skill folders in a checkout that Moly did not place, one entry per name across both folders.
async function ownSkillFolders(root: string): Promise<Map<string, ForeignSkill[]>> {
  const folders = PROJECT_SKILL_FOLDERS.map(({ vendor, dir }) => ({
    vendor,
    skillsDir: join(root, dir)
  }))
  const found = new Map<string, ForeignSkill[]>()
  for (const folder of folders) {
    const siblings = folders.filter((other) => other !== folder)
    const { foreign } = await readForeignSkills(
      folder.skillsDir,
      folder.vendor,
      {},
      undefined,
      siblings
    )
    for (const skill of foreign) found.set(skill.name, [...(found.get(skill.name) ?? []), skill])
  }
  return found
}

async function skillFacts(
  root: string,
  committed: boolean,
  env: NodeJS.ProcessEnv
): Promise<SkillFolderFacts[]> {
  return Promise.all(
    [...(await ownSkillFolders(root))].map(async ([name, copies]) => {
      const folders = copies.map((copy) => copy.path)
      const log = committed
        ? await git(
            root,
            [
              'log',
              '--diff-filter=A',
              '--format=%H%x09%aI',
              '--',
              ...folders.map((f) => relative(root, f))
            ],
            env
          )
        : ''
      const [commit, at] = splitLines(log.trim()).pop()?.split('\t') ?? []
      const times = await Promise.all(folders.map(modifiedAt))
      return {
        name,
        description: copies[0]?.description ?? '',
        added: commit && at ? { commit, at } : null,
        modifiedAt: times.reduce((first, time) => (time < first ? time : first))
      }
    })
  )
}

// git exits 128 for a revision or repository it cannot read; timeouts and spawn errors still surface.
async function unlessGitUnreadable<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read
  } catch (error) {
    if (
      error instanceof Error &&
      error.cause instanceof Error &&
      'code' in error.cause &&
      error.cause.code === 128
    )
      return null
    throw error
  }
}

export async function readProjectSkills(
  repoPath: string,
  tasks: readonly Task[],
  sessions: readonly Session[],
  env: NodeJS.ProcessEnv
): Promise<ProjectSkill[]> {
  const branches = new Set(await listBranches(repoPath, env))
  const committed = branches.size > 0
  const taskFacts = await Promise.all(
    tasks
      .filter((task) => task.worktreePath !== repoPath)
      .map(async (task): Promise<TaskSkillFacts | null> => {
        const tracked = branches.has(task.branch)
        // null when the task's base can no longer be resolved, so that task alone is left out.
        const commits = tracked
          ? await unlessGitUnreadable(
              git(
                repoPath,
                [
                  'log',
                  '--format=%H',
                  `${task.baseCommit ?? task.baseRef}..refs/heads/${task.branch}`
                ],
                env
              )
            )
          : ''
        const skills = tracked
          ? await unlessGitUnreadable(skillFacts(task.worktreePath, true, env))
          : []
        if (commits === null || skills === null) return null
        return {
          id: task.id,
          title: task.title,
          branch: task.branch,
          sessions: sessions
            .filter((session) => session.taskId === task.id)
            .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)),
          commits: new Set(splitLines(commits).filter(Boolean)),
          skills
        }
      })
  )
  return projectSkillList(
    await skillFacts(repoPath, committed, env),
    taskFacts.filter((facts) => facts !== null)
  )
}

// Writes the same SKILL.md for Claude and Codex, after the format check and only when neither
// folder exists, so a refusal leaves the repository untouched. When one skills folder links to
// the other, the first write already created the second folder, so it is not written again.
export async function createProjectSkill(
  repoPath: string,
  name: string,
  description: string
): Promise<void> {
  const skill = { name: name.trim(), description: description.trim() }
  const issues = checkSkillFormat({ ...skill, compatibility: null, folder: skill.name })
  if (issues.length) throw new SkillFormatRefusal(skill.name, issues)
  const folders = PROJECT_SKILL_FOLDERS.map(({ dir }) => join(repoPath, dir, skill.name))
  const exists = (folder: string): Promise<boolean> =>
    atPath(folder, unlessCode('ENOENT', null, lstat(folder))).then(Boolean)
  for (const folder of folders) {
    if (await exists(folder))
      throw new Error(t('skills.projectSkillExists', { name: skill.name, path: folder }))
  }
  const sameFolder = async (a: string, b: string): Promise<boolean> =>
    (await realpath(a)) === (await realpath(b))
  const text = `---\n${stringify(skill)}---\n\n# ${skill.name}\n`
  // mkdir names the topmost folder it made, so a failed create also removes the skills folders.
  const created: string[] = []
  try {
    for (const folder of folders) {
      if (created.length && (await exists(folder)) && (await sameFolder(folders[0], folder)))
        continue
      created.push((await atPath(folder, mkdir(folder, { recursive: true }))) ?? folder)
      await atPath(folder, writeFile(join(folder, SKILL_FILE), text, { flag: 'wx' }))
    }
  } catch (error) {
    await Promise.all(created.map((folder) => rm(folder, { recursive: true, force: true })))
    throw error
  }
}

export async function projectSkillFile(root: string, name: string): Promise<string> {
  validateSkillName(name)
  for (const { dir } of PROJECT_SKILL_FOLDERS)
    for (const marker of SKILL_MARKERS) {
      const file = join(root, dir, name, marker)
      if ((await atPath(file, unlessCode('ENOENT', null, lstat(file))))?.isFile()) return file
    }
  throw new Error(t('skills.projectSkillMissing', { name, path: root }))
}
