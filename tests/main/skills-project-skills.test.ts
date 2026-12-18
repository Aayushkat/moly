import { mkdir, readFile, readdir, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  createProjectSkill,
  projectSkillList,
  readProjectSkills
} from '../../src/main/skills/project-skills'
import { SkillFormatRefusal } from '../../src/main/skills/skill-format'
import { readSkillMeta } from '../../src/main/skills/skill-meta'
import { STAMP_FILE } from '../../src/main/skills/content-hash'
import { stampContent } from '../../src/main/skills/placement-state'
import { t } from '../../src/renderer/src/strings/t'
import type { Session, Task } from '../../src/shared/types'
import { crlfGitEnv, fixtureGitEnv, runGit } from '../fixtures/git'
import { tempRoot, writeSkill } from '../fixtures/skills'
import { linkFolder } from '../fixtures/fs'

const at = (day: number): string => `2026-11-${String(day).padStart(2, '0')}T10:00:00+00:00`

async function commitAll(env: NodeJS.ProcessEnv, cwd: string, day: number): Promise<void> {
  await runGit(env, cwd, 'add', '-A')
  await runGit(
    { ...env, GIT_AUTHOR_DATE: at(day), GIT_COMMITTER_DATE: at(day) },
    cwd,
    'commit',
    '-q',
    '-m',
    `day ${day}`
  )
}

function task(id: string, branch: string, worktreePath: string, baseCommit: string): Task {
  return {
    id,
    projectId: 'p',
    title: `Task ${id}`,
    branch,
    worktreePath,
    baseRef: 'main',
    baseCommit,
    ticket: null,
    adopted: false,
    createdAt: at(1)
  }
}

const session = (taskId: string, agent: Session['agent'], createdAt: string): Session =>
  ({ id: `${taskId}-${agent}`, taskId, agent, createdAt }) as Session

it('says a skill was added by you unless its commit was made on a task branch, by the session then running', () => {
  const tasks = [
    {
      id: 't1',
      title: 'Deploy checks',
      branch: 'deploy',
      sessions: [
        { agent: 'claude' as const, createdAt: at(1) },
        { agent: 'codex' as const, createdAt: at(2) }
      ],
      commits: new Set(['c2', 'c3']),
      skills: [
        {
          name: 'drafted',
          description: 'Drafted',
          added: { commit: 'c3', at: at(5) },
          modifiedAt: at(5)
        },
        { name: 'scratch', description: 'Not committed', added: null, modifiedAt: at(5) },
        { name: 'shared', description: 'On main too', added: null, modifiedAt: at(5) }
      ]
    }
  ]
  expect(
    projectSkillList(
      [
        { name: 'shared', description: 'On main too', added: null, modifiedAt: at(3) },
        {
          name: 'mine',
          description: 'Mine',
          added: { commit: 'c1', at: at(1) },
          modifiedAt: at(4)
        },
        {
          name: 'merged',
          description: 'Merged',
          added: { commit: 'c2', at: at(1) },
          modifiedAt: at(4)
        }
      ],
      tasks
    )
  ).toEqual([
    {
      name: 'merged',
      description: 'Merged',
      by: { kind: 'task', agent: 'claude', task: 'Deploy checks' },
      at: at(1),
      branch: null,
      taskId: null
    },
    {
      name: 'mine',
      description: 'Mine',
      by: { kind: 'you' },
      at: at(1),
      branch: null,
      taskId: null
    },
    {
      name: 'shared',
      description: 'On main too',
      by: { kind: 'you' },
      at: at(3),
      branch: null,
      taskId: null
    },
    {
      name: 'drafted',
      description: 'Drafted',
      by: { kind: 'task', agent: 'codex', task: 'Deploy checks' },
      at: at(5),
      branch: 'deploy',
      taskId: 't1'
    }
  ])
})

it('lists skills written in the repository, who added them and when, and those only on a task branch', async () => {
  const root = tempRoot('project-skills')
  const env = fixtureGitEnv(root)
  const repo = join(root, 'repo')
  await mkdir(repo)
  await runGit(env, repo, 'init', '-q', '-b', 'main')
  await writeSkill(join(repo, '.claude', 'skills', 'mine'), 'mine', 'Written by hand')
  await writeSkill(join(repo, '.agents', 'skills', 'mine'), 'mine', 'Written by hand')
  await writeFile(join(repo, 'README.md'), 'repo')
  await commitAll(env, repo, 1)
  const base = await runGit(env, repo, 'rev-parse', 'HEAD')
  const worktree = join(root, 'wt')
  await runGit(env, repo, 'worktree', 'add', '-q', '-b', 'agent-work', worktree)
  await writeSkill(join(worktree, '.claude', 'skills', 'merged'), 'merged', 'Written by an agent')
  await commitAll(env, worktree, 2)
  await runGit(env, repo, 'merge', '-q', '--no-ff', '-m', 'merge', 'agent-work')
  await writeSkill(join(worktree, '.agents', 'skills', 'drafted'), 'drafted', 'Not merged yet')
  await commitAll(env, worktree, 3)
  await writeSkill(join(worktree, '.claude', 'skills', 'scratch'), 'scratch', 'Not committed')
  await writeSkill(join(repo, '.claude', 'skills', 'fresh'), 'fresh', 'Not committed')
  await utimes(
    join(repo, '.claude', 'skills', 'fresh', 'SKILL.md'),
    new Date(at(4)),
    new Date(at(4))
  )
  const placed = join(repo, '.claude', 'skills', 'placed')
  await writeSkill(placed, 'placed', 'Placed by Moly')
  await writeFile(join(placed, STAMP_FILE), stampContent('placed', 'h', 'h'))

  const skills = await readProjectSkills(
    repo,
    [task('t1', 'agent-work', worktree, base)],
    [session('t1', 'codex', at(2)), session('t1', 'claude', at(1))],
    env
  )

  expect(skills.map(({ name, by, branch }) => [name, by, branch])).toEqual([
    ['fresh', { kind: 'you' }, null],
    ['merged', { kind: 'task', agent: 'codex', task: 'Task t1' }, null],
    ['mine', { kind: 'you' }, null],
    ['drafted', { kind: 'task', agent: 'codex', task: 'Task t1' }, 'agent-work']
  ])
  expect(skills.map((skill) => Date.parse(skill.at))).toEqual(
    [4, 2, 1, 3].map((day) => Date.parse(at(day)))
  )
  expect(skills.find((skill) => skill.name === 'mine')?.description).toBe('Written by hand')
})

it('tells a skill a task committed when git answers in CRLF', async () => {
  const root = tempRoot('project-skills-crlf')
  const env = fixtureGitEnv(root)
  const repo = join(root, 'repo')
  await mkdir(repo)
  await runGit(env, repo, 'init', '-q', '-b', 'main')
  await writeFile(join(repo, 'README.md'), 'repo')
  await commitAll(env, repo, 1)
  const base = await runGit(env, repo, 'rev-parse', 'HEAD')
  const worktree = join(root, 'worktree')
  await runGit(env, repo, 'worktree', 'add', '-q', '-b', 'agent-work', worktree)
  await writeSkill(join(worktree, '.claude', 'skills', 'drafted'), 'drafted', 'By an agent')
  await commitAll(env, worktree, 2)

  const skills = await readProjectSkills(
    repo,
    [task('t1', 'agent-work', worktree, base)],
    [session('t1', 'codex', at(2))],
    await crlfGitEnv(env, root)
  )

  expect(skills.map((skill) => [skill.name, skill.by, Date.parse(skill.at)])).toEqual([
    ['drafted', { kind: 'task', agent: 'codex', task: 'Task t1' }, Date.parse(at(2))]
  ])
})

it('leaves out only the task whose base commit is gone and still lists the checkout and the other tasks', async () => {
  const root = tempRoot('project-skills-missing-base')
  const env = fixtureGitEnv(root)
  const repo = join(root, 'repo')
  await mkdir(repo)
  await runGit(env, repo, 'init', '-q', '-b', 'main')
  await writeSkill(join(repo, '.claude', 'skills', 'mine'), 'mine', 'Written by hand')
  await writeFile(join(repo, 'README.md'), 'repo')
  await commitAll(env, repo, 1)
  const base = await runGit(env, repo, 'rev-parse', 'HEAD')
  const good = join(root, 'good')
  const lost = join(root, 'lost')
  await runGit(env, repo, 'worktree', 'add', '-q', '-b', 'good-work', good)
  await runGit(env, repo, 'worktree', 'add', '-q', '-b', 'lost-work', lost)
  await writeSkill(join(good, '.claude', 'skills', 'good-draft'), 'good-draft', 'Good task')
  await commitAll(env, good, 2)
  await writeSkill(join(lost, '.claude', 'skills', 'lost-draft'), 'lost-draft', 'Lost base')
  await commitAll(env, lost, 3)

  const skills = await readProjectSkills(
    repo,
    [task('t1', 'lost-work', lost, '0'.repeat(40)), task('t2', 'good-work', good, base)],
    [],
    env
  )

  expect(skills.map(({ name, branch }) => [name, branch])).toEqual([
    ['mine', null],
    ['good-draft', 'good-work']
  ])
})

it('leaves out only the task whose worktree git cannot read and still lists the checkout and the other tasks', async () => {
  const root = tempRoot('project-skills-broken-worktree')
  const env = fixtureGitEnv(root)
  const repo = join(root, 'repo')
  await mkdir(repo)
  await runGit(env, repo, 'init', '-q', '-b', 'main')
  await writeSkill(join(repo, '.claude', 'skills', 'mine'), 'mine', 'Written by hand')
  await writeFile(join(repo, 'README.md'), 'repo')
  await commitAll(env, repo, 1)
  const base = await runGit(env, repo, 'rev-parse', 'HEAD')
  const good = join(root, 'good')
  const pruned = join(root, 'pruned')
  const unlinked = join(root, 'unlinked')
  await runGit(env, repo, 'worktree', 'add', '-q', '-b', 'good-work', good)
  await runGit(env, repo, 'worktree', 'add', '-q', '-b', 'pruned-work', pruned)
  await runGit(env, repo, 'worktree', 'add', '-q', '-b', 'unlinked-work', unlinked)
  await writeSkill(join(good, '.claude', 'skills', 'good-draft'), 'good-draft', 'Good task')
  await commitAll(env, good, 2)
  await writeSkill(join(pruned, '.claude', 'skills', 'pruned-draft'), 'pruned-draft', 'Pruned')
  await commitAll(env, pruned, 3)
  await writeSkill(
    join(unlinked, '.claude', 'skills', 'unlinked-draft'),
    'unlinked-draft',
    'Unlinked'
  )
  await commitAll(env, unlinked, 4)
  await rm(join(repo, '.git', 'worktrees', 'pruned'), { recursive: true })
  await rm(join(unlinked, '.git'))

  const skills = await readProjectSkills(
    repo,
    [
      task('t1', 'pruned-work', pruned, base),
      task('t2', 'good-work', good, base),
      task('t3', 'unlinked-work', unlinked, base)
    ],
    [],
    env
  )

  expect(skills.map(({ name, branch }) => [name, branch])).toEqual([
    ['mine', null],
    ['good-draft', 'good-work']
  ])
})

it('falls back to the base branch and leaves the task out when that is gone too', async () => {
  const root = tempRoot('project-skills-missing-base-ref')
  const env = fixtureGitEnv(root)
  const repo = join(root, 'repo')
  await mkdir(repo)
  await runGit(env, repo, 'init', '-q', '-b', 'main')
  await writeSkill(join(repo, '.claude', 'skills', 'mine'), 'mine', 'Written by hand')
  await writeFile(join(repo, 'README.md'), 'repo')
  await commitAll(env, repo, 1)
  const lost = join(root, 'lost')
  await runGit(env, repo, 'worktree', 'add', '-q', '-b', 'lost-work', lost)
  await writeSkill(join(lost, '.claude', 'skills', 'lost-draft'), 'lost-draft', 'Lost base')
  await commitAll(env, lost, 2)

  const skills = await readProjectSkills(
    repo,
    [{ ...task('t1', 'lost-work', lost, ''), baseCommit: null, baseRef: 'gone' }],
    [],
    env
  )

  expect(skills.map(({ name }) => name)).toEqual(['mine'])
})

it('creates SKILL.md for both agents in the repository with the name and when to use it', async () => {
  const repo = tempRoot('project-skill-new')
  await createProjectSkill(repo, 'deploy-check', 'Use before deploying the site.')
  for (const folder of ['.claude', '.agents']) {
    const meta = await readSkillMeta(join(repo, folder, 'skills', 'deploy-check'))
    expect(meta).toMatchObject({
      ok: true,
      name: 'deploy-check',
      description: 'Use before deploying the site.'
    })
  }
  expect(
    await readFile(join(repo, '.claude', 'skills', 'deploy-check', 'SKILL.md'), 'utf8')
  ).toContain('# deploy-check')
})

it('refuses a new project skill that breaks the SKILL.md format and writes nothing', async () => {
  const repo = tempRoot('project-skill-refused')
  const refused = createProjectSkill(repo, 'Deploy--Check', 'Use before deploying.')
  await expect(refused).rejects.toBeInstanceOf(SkillFormatRefusal)
  await expect(refused).rejects.toThrow(t('skills.format.nameCapitals'))
  await expect(createProjectSkill(repo, 'deploy-check', '')).rejects.toThrow(
    t('skills.format.descriptionLength')
  )
  expect(await readdir(repo)).toEqual([])
})

it('refuses a new project skill whose folder already exists and writes nothing', async () => {
  const repo = tempRoot('project-skill-exists')
  await writeSkill(join(repo, '.agents', 'skills', 'deploy-check'), 'deploy-check', 'Old')
  await expect(createProjectSkill(repo, 'deploy-check', 'New')).rejects.toThrow(
    t('skills.projectSkillExists', {
      name: 'deploy-check',
      path: join(repo, '.agents', 'skills', 'deploy-check')
    })
  )
  expect(await readdir(repo)).toEqual(['.agents'])
})

it.each([
  ['.claude', '.agents'],
  ['.agents', '.claude']
])('creates one skill when %s/skills links to %s/skills', async (link, target) => {
  const repo = tempRoot('project-skill-linked')
  await mkdir(join(repo, target, 'skills'), { recursive: true })
  await mkdir(join(repo, link))
  await linkFolder(join(repo, target, 'skills'), join(repo, link, 'skills'))
  await createProjectSkill(repo, 'deploy-check', 'Use before deploying the site.')
  expect(await readdir(join(repo, target, 'skills'))).toEqual(['deploy-check'])
  expect(await readSkillMeta(join(repo, link, 'skills', 'deploy-check'))).toMatchObject({
    ok: true,
    name: 'deploy-check'
  })
})

it('refuses a name that exists through linked skills folders and keeps the existing skill', async () => {
  const repo = tempRoot('project-skill-linked-exists')
  await writeSkill(join(repo, '.agents', 'skills', 'deploy-check'), 'deploy-check', 'Old')
  await mkdir(join(repo, '.claude'))
  await symlink(join(repo, '.agents', 'skills'), join(repo, '.claude', 'skills'))
  await expect(createProjectSkill(repo, 'deploy-check', 'New')).rejects.toThrow(
    t('skills.projectSkillExists', {
      name: 'deploy-check',
      path: join(repo, '.claude', 'skills', 'deploy-check')
    })
  )
  expect(
    await readFile(join(repo, '.agents', 'skills', 'deploy-check', 'SKILL.md'), 'utf8')
  ).toContain('Old')
})
