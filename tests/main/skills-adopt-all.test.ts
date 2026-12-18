import { chmod, lstat, mkdir, rm, truncate, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { adoptSkill, scanAdoptCopies } from '../../src/main/skills/adopt'
import { readSkillActivity } from '../../src/main/skills/activity'
import * as foreignSkills from '../../src/main/skills/foreign-skills'
import { readLibraryIndex } from '../../src/main/skills/library-index'
import {
  emptySkipped,
  planAdoptAll,
  runAdoptAll,
  type AdoptPlan,
  type AdoptReport,
  type AdoptRun
} from '../../src/renderer/src/components/skills/adopt-all'
import type { SkillAdoptionResult, SkillsTarget } from '../../src/shared/types'
import { seedLibrary, tempRoot, writeSkill } from '../fixtures/skills'
import { linkFolder } from '../fixtures/fs'

async function build(): Promise<{
  library: string
  dirs: string[]
  targets: SkillsTarget[]
}> {
  const root = tempRoot('skills-adopt-all')
  const library = join(root, 'library')
  await seedLibrary(library, ['known'])
  const claude = join(root, 'claude/skills')
  const codex = join(root, 'codex/skills')
  for (const name of ['a', 'b', 'c']) await writeSkill(join(claude, name), name, 'Plain', name)
  await writeSkill(join(codex, 'c'), 'c', 'Plain', 'c')
  await writeSkill(join(claude, 'known'), 'known', 'Plain')
  await writeSkill(join(claude, 'dup'), 'dup', 'Plain', 'one')
  await writeSkill(join(codex, 'dup'), 'dup', 'Plain', 'two')
  await mkdir(join(claude, 'broken'), { recursive: true })
  await writeFile(join(claude, 'broken/SKILL.md'), 'no front matter')
  await writeSkill(join(claude, 'big'), 'big', 'Plain')
  await writeFile(join(claude, 'big/blob'), '')
  await truncate(join(claude, 'big/blob'), 52_000_000)
  await writeSkill(join(root, 'elsewhere/ext'), 'ext', 'Lives elsewhere')
  await linkFolder(join(root, 'elsewhere/ext'), join(claude, 'ext'))
  await writeSkill(join(claude, 'kit'), 'kit', 'Router')
  await mkdir(join(claude, 'kit/.git'), { recursive: true })
  await writeSkill(join(claude, 'kit/inner'), 'inner', 'Nested')
  await writeSkill(join(claude, 'synced/acct/pulled'), 'pulled', 'From claude.ai')
  const targets: SkillsTarget[] = []
  for (const [id, vendor, skillsDir] of [
    ['base:claude', 'claude', claude],
    ['base:codex', 'codex', codex]
  ] as const) {
    const { foreign, suites, synced } = await foreignSkills.readForeignSkills(skillsDir, vendor, {})
    targets.push({
      id,
      vendor,
      skillsDir,
      states: {},
      links: {},
      foreign,
      suites,
      synced,
      legacy: []
    })
  }
  return { library, dirs: [claude, codex], targets }
}

it('plans only plain skills and skips the rest with a reason', async () => {
  const { targets } = await build()
  const plan = planAdoptAll(targets, new Set(['known']))
  expect(plan.add.map(({ skill }) => skill.name)).toEqual(['a', 'b', 'c'])
  expect(plan.skipped).toEqual({
    link: ['ext'],
    suite: ['kit'],
    synced: ['pulled'],
    unreadable: ['broken'],
    large: ['big'],
    inLibrary: ['known'],
    conflict: ['dup']
  })
})

it('adds skills one by one through the single path, stamping same-content copies', async () => {
  const { library, dirs, targets } = await build()
  const plan = planAdoptAll(targets, new Set(['known']))
  const progress: number[] = []
  const report = await runAdoptAll(plan, {
    adopt: (target, key) =>
      adoptSkill(
        library,
        target.skillsDir,
        key,
        dirs,
        () => [],
        () => undefined,
        () => target.vendor
      ),
    cancelled: () => false,
    progress: (done) => progress.push(done)
  })
  expect(report).toMatchObject({ added: ['a', 'b', 'c'], failed: [], remaining: 0 })
  expect(progress).toEqual([0, 1, 2])
  const index = await readLibraryIndex(library)
  expect(Object.keys(index.skills).sort()).toEqual(['a', 'b', 'c', 'known'])
  expect(index.skills.c.placements).toEqual(dirs)
  for (const name of ['a', 'b', 'c'])
    expect(
      (await readSkillActivity(library, name)).filter((entry) => entry.action === 'added')
    ).toHaveLength(1)
})

const item = (name: string): AdoptPlan['add'][number] => ({
  target: { id: 't', skillsDir: '/t' } as SkillsTarget,
  skill: { name, description: '', path: `/t/${name}`, key: name, hash: name }
})
const result = (name: string, over: Partial<SkillAdoptionResult> = {}): SkillAdoptionResult =>
  ({
    kind: 'adopted',
    name,
    placements: [`/t/${name}`],
    different: [],
    skipped: [],
    failed: [],
    ...over
  }) as SkillAdoptionResult

function fake(over: Partial<AdoptRun>): AdoptRun {
  return {
    adopt: async (_target, key) => result(key),
    cancelled: () => false,
    progress: () => {},
    ...over
  }
}

it('stops after the current skill when cancelled', async () => {
  const plan: AdoptPlan = { add: ['a', 'b', 'c'].map(item), skipped: emptySkipped() }
  let calls = 0
  const report = await runAdoptAll(
    plan,
    fake({
      adopt: async (_target, key) => {
        calls++
        return result(key)
      },
      cancelled: () => calls >= 1
    })
  )
  expect(report).toMatchObject({ added: ['a'], remaining: 2 })
})

it('keeps going after a failure and reports every failed copy with its message', async () => {
  const plan: AdoptPlan = { add: ['a', 'b', 'c', 'd'].map(item), skipped: emptySkipped() }
  const report = await runAdoptAll(
    plan,
    fake({
      adopt: async (_target, key) => {
        if (key === 'a') throw new Error('disk full')
        if (key === 'b')
          return result('b', { placements: [], failed: [{ path: '/t/b', message: 'changed' }] })
        if (key === 'c') return result('c', { failed: [{ path: '/t/c2', message: 'read-only' }] })
        return result(key)
      }
    })
  )
  expect(report.added).toEqual(['c', 'd'])
  expect(report.failed).toEqual([
    { name: 'a', message: 'disk full' },
    { name: 'b', message: 'changed' },
    { name: 'c', message: 'read-only' }
  ])
})

it('leaves nothing in the library when no copy of a skill can be stamped', async () => {
  const root = tempRoot('skills-adopt-all-undo')
  const library = join(root, 'library')
  await seedLibrary(library, [])
  const claude = join(root, 'claude/skills')
  await writeSkill(join(claude, 'locked'), 'locked', 'Plain')
  await chmod(join(claude, 'locked'), 0o555)
  try {
    const { foreign } = await foreignSkills.readForeignSkills(claude, 'claude', {})
    const adopted = await adoptSkill(
      library,
      claude,
      'locked',
      [claude],
      () => [],
      () => undefined,
      () => 'claude'
    )
    expect(adopted).toMatchObject({ placements: [], failed: [{}] })
    expect(foreign).toHaveLength(1)
    expect(Object.keys((await readLibraryIndex(library)).skills)).toEqual([])
    await expect(lstat(join(library, 'locked'))).rejects.toThrow()
  } finally {
    await chmod(join(claude, 'locked'), 0o755)
  }
})

it('plans the 53 plain skills of a Base and none of the links, suites or synced skills', async () => {
  const root = tempRoot('skills-adopt-all-base')
  const claude = join(root, 'claude/skills')
  for (let index = 0; index < 53; index++)
    await writeSkill(join(claude, `plain-${index}`), `plain-${index}`, 'Plain', String(index))
  await writeSkill(join(root, 'elsewhere/ext'), 'ext', 'Lives elsewhere')
  await linkFolder(join(root, 'elsewhere/ext'), join(claude, 'ext'))
  await writeSkill(join(claude, 'kit'), 'kit', 'Router')
  await mkdir(join(claude, 'kit/.git'), { recursive: true })
  await writeSkill(join(claude, 'kit/inner'), 'inner', 'Nested')
  await writeSkill(join(claude, 'synced/acct/pulled'), 'pulled', 'From claude.ai')
  const { foreign, suites, synced } = await foreignSkills.readForeignSkills(claude, 'claude', {})
  const target: SkillsTarget = {
    id: 'base:claude',
    vendor: 'claude',
    skillsDir: claude,
    states: {},
    links: {},
    foreign,
    suites,
    synced,
    legacy: []
  }
  const plan = planAdoptAll([target], new Set())
  expect(plan.add).toHaveLength(53)
  expect(plan.add.every(({ skill }) => skill.name.startsWith('plain-'))).toBe(true)
  expect(plan.skipped).toMatchObject({ link: ['ext'], suite: ['kit'], synced: ['pulled'] })
})

it('skips a name whose copy in another place has different content', async () => {
  const { targets } = await build()
  const [claude, codex] = targets
  const plan = planAdoptAll([claude], new Set(['known']), [claude, codex])
  expect(plan.add.map(({ skill }) => skill.name)).toEqual(['a', 'b', 'c'])
  expect(plan.skipped.conflict).toEqual(['dup'])
  const alone = planAdoptAll([claude], new Set(['known']))
  expect(alone.skipped.conflict).toEqual([])
  expect(alone.add.map(({ skill }) => skill.name)).toContain('dup')
})

it('counts a name that appeared in the library meanwhile as skipped', async () => {
  const plan: AdoptPlan = { add: [item('a')], skipped: emptySkipped() }
  const report = await runAdoptAll(
    plan,
    fake({ adopt: async () => ({ kind: 'exists', name: 'a' }) })
  )
  expect(report).toMatchObject({ added: [] })
  expect(report.skipped.inLibrary).toEqual(['a'])
})

async function scannedRun(
  names: string[],
  afterScan: (claude: string) => Promise<void>
): Promise<{ report: AdoptReport; reads: number; library: string }> {
  const root = tempRoot('skills-adopt-all-once')
  const library = join(root, 'library')
  await seedLibrary(library, [])
  const claude = join(root, 'claude/skills')
  const codex = join(root, 'codex/skills')
  for (const name of names) await writeSkill(join(claude, name), name, 'Plain', name)
  const dirs = [claude, codex]
  const reads = vi.spyOn(foreignSkills, 'readForeignSkills')
  try {
    const scanned = await scanAdoptCopies(
      dirs,
      () => [],
      () => 'claude'
    )
    await afterScan(claude)
    const report = await runAdoptAll(
      {
        add: names.map((name) => ({
          target: { id: 't', skillsDir: claude } as SkillsTarget,
          skill: { name, description: '', path: join(claude, name), key: name, hash: name }
        })),
        skipped: emptySkipped()
      },
      {
        adopt: (target, key) =>
          adoptSkill(
            library,
            target.skillsDir,
            key,
            dirs,
            () => [],
            () => undefined,
            () => 'claude',
            scanned
          ),
        cancelled: () => false,
        progress: () => {}
      }
    )
    return { report, reads: reads.mock.calls.length, library }
  } finally {
    reads.mockRestore()
  }
}

it('reads the not-managed skills once for a whole run', async () => {
  const { report, reads } = await scannedRun(['a', 'b', 'c'], async () => {})
  expect(report.added).toEqual(['a', 'b', 'c'])
  expect(reads).toBe(2)
})

it('reports a skill removed after the scan as failed and adds the others', async () => {
  const { report, library } = await scannedRun(['a', 'b', 'c'], (claude) =>
    rm(join(claude, 'b'), { recursive: true })
  )
  expect(report.added).toEqual(['a', 'c'])
  expect(report.failed.map((item) => item.name)).toEqual(['b'])
  expect(Object.keys((await readLibraryIndex(library)).skills).sort()).toEqual(['a', 'c'])
})
