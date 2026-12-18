import { mkdir, writeFile, symlink, readdir, lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../../src/main/store'
import { hashSkillFolder } from '../../../src/main/skills/content-hash'
import { readLibraryIndex, writeLibraryIndex } from '../../../src/main/skills/library-index'
import type { AppState } from '../../../src/shared/types'
import * as codexLegacy from '../../../src/main/skills/codex-legacy'
import * as foreignSkills from '../../../src/main/skills/foreign-skills'
import * as placement from '../../../src/main/skills/placement'
import { t } from '../../../src/renderer/src/strings/t'
import { placementService } from '../../../src/main/skills/placement-service'
import { tempRoot, seedLibrary, writeSkill } from '../../fixtures/skills'

vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))
const state = { spaces: [], projects: [] } as unknown as AppState

it('resolves only known target ids and refuses paths before touching disk', async () => {
  const { api: service } = placementService(
    () => state,
    async () => ({ PATH: '/stub' }),
    () => {}
  )
  await expect(service.applySkillPreset('p', ['base:claude', '/tmp/path'], true)).rejects.toThrow(
    'target'
  )
  await expect(service.applySkillPreset('p', [], true)).rejects.toThrow('target')
  await expect(service.adoptSkill('/tmp/path', 's')).rejects.toThrow('target')
  await expect(service.replaceForeignSkill('/tmp/path', 's')).rejects.toThrow('target')
  await expect(service.placeSkill('s', '/tmp/renderer-path', false)).rejects.toThrow('target')
  await expect(service.readSkillEdits('s', '/tmp/path')).rejects.toThrow('target')
  await expect(service.saveSkillEdits('s', '/tmp/path')).rejects.toThrow('target')
  await expect(service.removeSkill('s', 'project:missing:claude')).rejects.toThrow('target')
  await expect(service.placeSkill('../escape', 'base:claude', false)).rejects.toThrow('name')
})

it('refuses an undiscovered adoption key before using it as a path', async () => {
  const { api: service } = placementService(
    () => state,
    async () => ({}),
    () => {}
  )
  await expect(service.adoptSkill('base:claude', '/renderer/path')).rejects.toThrow('adopted')
})

let root: string
async function setup(): Promise<string> {
  root = tempRoot('placement-service')
  vi.stubEnv('MOLY_HOME', root)
  vi.stubEnv('MOLY_CLAUDE_BASE', join(root, 'claude'))
  vi.stubEnv('MOLY_CODEX_BASE', join(root, 'codex'))
  vi.stubEnv('MOLY_AGENTS_BASE', join(root, 'agents'))
  const library = join(root, 'skills')
  await seedLibrary(library, ['alpha'], { description: 'Alpha' })
  return library
}
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

it.each(['remove', 'preset'] as const)(
  'emits one invalidation for a bulk %s',
  async (operation) => {
    const library = await setup()
    const index = await readLibraryIndex(library)
    await writeSkill(join(library, 'beta'), 'beta', 'Beta')
    index.skills.beta = {
      ...index.skills.alpha,
      hash: await hashSkillFolder(join(library, 'beta'))
    }
    index.presets = [{ id: 'both', name: 'Both', skills: ['alpha', 'beta'] }]
    await writeLibraryIndex(library, index)
    const onChange = vi.fn()
    const service = placementService(defaultState, async () => ({}), onChange)
    if (operation === 'remove') await service.api.removeLibrarySkills(['alpha', 'beta'])
    else await service.api.applySkillPreset('both', ['base:claude', 'base:codex'], true)
    expect(onChange).toHaveBeenCalledOnce()
    await service.drain()
  }
)

it('cleans real placement staging directories at service startup and leaves links untouched', async () => {
  await setup()
  const dir = join(root, 'claude/skills')
  const stale = join(dir, '.molylab-staging-alpha-crash')
  const staging = join(root, 'claude/.molylab-staging')
  const outside = join(root, 'outside')
  for (const path of [stale, join(staging, 'alpha-crash'), outside]) {
    await mkdir(path, { recursive: true })
    await writeFile(join(path, 'keep'), 'contents')
  }
  await symlink(outside, join(dir, '.molylab-staging-link'))
  await symlink(outside, join(staging, 'linked'))
  const service = placementService(
    defaultState,
    async () => ({}),
    () => {}
  )
  await service.drain()
  await expect(lstat(stale)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await readdir(staging)).toEqual(['linked'])
  expect((await lstat(join(dir, '.molylab-staging-link'))).isSymbolicLink()).toBe(true)
  expect(await readdir(outside)).toEqual(['keep'])
})

it('reports startup cleanup failure without rejecting the first queued operation', async () => {
  await setup()
  const error = new Error('cleanup failed')
  vi.spyOn(placement, 'cleanSkillStaging').mockRejectedValue(error)
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  const service = placementService(
    defaultState,
    async () => ({}),
    () => {}
  )
  await expect(service.api.placeSkill('alpha', 'base:claude', false)).resolves.toMatchObject({
    state: 'current'
  })
  expect(report).toHaveBeenCalledWith(t('skills.stagingCleanupFailed'), error)
  await service.drain()
})

it('drains every startup cleanup and reports every failure', async () => {
  await setup()
  const first = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  vi.spyOn(placement, 'cleanSkillStaging')
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  const service = placementService(
    defaultState,
    async () => ({}),
    () => {}
  )
  const drained = vi.fn()
  const pending = service.drain().then(drained)
  const firstError = new Error('first cleanup failed')
  first.reject(firstError)
  await Promise.resolve()
  await Promise.resolve()
  expect(drained).not.toHaveBeenCalled()
  const secondError = new Error('second cleanup failed')
  second.reject(secondError)
  await pending
  expect(drained).toHaveBeenCalledOnce()
  expect(report.mock.calls).toEqual([
    [t('skills.stagingCleanupFailed'), firstError],
    [t('skills.stagingCleanupFailed'), secondError]
  ])
})

it('moves stamped copies from the old Codex folder at service startup', async () => {
  const library = await setup()
  await placement.placeSkill(library, 'alpha', join(root, 'codex/skills'))
  const service = placementService(
    defaultState,
    async () => ({}),
    () => {}
  )
  await service.drain()
  await expect(lstat(join(root, 'agents/skills/alpha/.molylab-skill.json'))).resolves.toBeTruthy()
  await expect(lstat(join(root, 'codex/skills/alpha'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('reports a failed startup move without rejecting the first queued operation', async () => {
  await setup()
  const error = new Error('move failed')
  vi.spyOn(codexLegacy, 'moveLegacyCodexCopies').mockRejectedValue(error)
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  const service = placementService(
    defaultState,
    async () => ({}),
    () => {}
  )
  await expect(service.api.placeSkill('alpha', 'base:claude', false)).resolves.toMatchObject({
    state: 'current'
  })
  expect(report).toHaveBeenCalledWith(t('skills.legacyMoveFailed'), error)
  await service.drain()
})

it('turns library skills on and off in every agent folder of a place and skips the rest', async () => {
  const library = await setup()
  const service = placementService(
    defaultState,
    async () => ({}),
    () => {}
  )
  const folders = [join(root, 'claude', 'skills'), join(root, 'agents', 'skills')]
  const on = await service.setScopeSkills({ kind: 'base' }, ['alpha', 'outside'], true)
  expect(on).toEqual({ changed: 2, skipped: 1, kept: 0, failed: [] })
  for (const folder of folders) expect(await readdir(folder)).toContain('alpha')
  const off = await service.setScopeSkills({ kind: 'base' }, ['alpha'], false)
  expect(off).toEqual({ changed: 2, skipped: 0, kept: 0, failed: [] })
  for (const folder of folders) expect(await readdir(folder)).not.toContain('alpha')
  expect(Object.keys((await readLibraryIndex(library)).skills)).toEqual(['alpha'])
  await expect(
    service.setScopeSkills({ kind: 'space', spaceId: defaultState().spaces[0].id }, ['alpha'], true)
  ).rejects.toThrow(t('skills.invalidTarget'))
  await service.drain()
})

it('scans once for an Add all run and fails only the skill that changed after the scan', async () => {
  await setup()
  const claude = join(root, 'claude/skills')
  for (const name of ['a', 'b', 'c']) await writeSkill(join(claude, name), name, 'Plain', name)
  const reads = vi.spyOn(foreignSkills, 'readForeignSkills')
  const fixed = defaultState()
  const service = placementService(
    () => fixed,
    async () => ({}),
    () => {}
  )
  await service.api.beginAdoptRun()
  const scanReads = reads.mock.calls.length
  await writeFile(join(claude, 'b/SKILL.md'), 'changed after the scan')
  await expect(service.api.adoptSkill('base:claude', 'a')).resolves.toBeDefined()
  await expect(service.api.adoptSkill('base:claude', 'b')).rejects.toThrow()
  await expect(service.api.adoptSkill('base:claude', 'c')).resolves.toBeDefined()
  expect(reads.mock.calls.length).toBe(scanReads)
  await service.api.endAdoptRun()
  await service.drain()
})

async function adoptRunFixture(): Promise<ReturnType<typeof placementService>> {
  await setup()
  const claude = join(root, 'claude/skills')
  await writeSkill(join(claude, 'a'), 'a', 'Plain', 'a')
  const fixed = defaultState()
  const service = placementService(
    () => fixed,
    async () => ({}),
    () => {}
  )
  await service.api.beginAdoptRun()
  await writeSkill(join(claude, 'late'), 'late', 'Plain', 'late')
  return service
}

it('a single add scans fresh once the run is ended without further adopts', async () => {
  const service = await adoptRunFixture()
  await service.api.adoptSkill('base:claude', 'a')
  await service.api.endAdoptRun()
  await expect(service.api.adoptSkill('base:claude', 'late')).resolves.toBeDefined()
  await service.drain()
})

it('drops the Add all scan after the run has been idle', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const service = await adoptRunFixture()
    await vi.advanceTimersByTimeAsync(60_000)
    await expect(service.api.adoptSkill('base:claude', 'late')).resolves.toBeDefined()
    await service.drain()
  } finally {
    vi.useRealTimers()
  }
})
