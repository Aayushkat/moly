import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { placementService } from '../../../src/main/skills/placement-service'
import { defaultState } from '../../../src/main/store'
import * as git from '../../../src/main/skills/sources/git'
import * as copying from '../../../src/main/config/fs-safe'
import { tempRoot, skillMarkdown } from '../../fixtures/skills'

vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))
vi.mock('../../../src/main/skills/sources/git', async (original) => {
  const actual = await original<typeof git>()
  return { ...actual, withGitSkills: vi.fn(actual.withGitSkills) }
})
let root: string
async function setup(): Promise<void> {
  root = tempRoot('import-shutdown')
  vi.stubEnv('MOLY_HOME', root)
}
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

it.each(['inspect', 'import'] as const)(
  'aborts a pending %s clone, cleans it up and drains without installing',
  async (operation) => {
    await setup()
    const controller = new AbortController()
    const actual = await vi.importActual<typeof git>('../../../src/main/skills/sources/git')
    const started = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    let cloneRoot = ''
    let cloneAborted = false
    const run: git.GitSkillRunner = async (args, options) => {
      if (args.includes('clone')) {
        cloneRoot = options.cwd
        const repo = join(cloneRoot, 'repo')
        await mkdir(repo)
        await writeFile(join(repo, 'SKILL.md'), skillMarkdown('alpha', 'Alpha'))
        const abort = (): void => {
          cloneAborted = true
          release.resolve()
        }
        options.signal?.addEventListener('abort', abort, { once: true })
        started.resolve()
        try {
          await release.promise
          options.signal?.throwIfAborted()
        } finally {
          options.signal?.removeEventListener('abort', abort)
        }
        return ''
      }
      return 'a'.repeat(40)
    }
    vi.mocked(git.withGitSkills).mockImplementation((input, env, work, _run, signal) =>
      actual.withGitSkills(input, env, work, run, signal)
    )
    const service = placementService(
      defaultState,
      async () => ({}),
      () => {},
      controller.signal
    )
    const input = { kind: 'git' as const, location: 'https://example.com/skills.git' }
    const pending =
      operation === 'inspect'
        ? service.api.inspectSkillSource(input)
        : service.api.addSkills(input, ['alpha'], [])
    const outcome = pending.then(
      () => 'installed',
      () => 'aborted'
    )
    await started.promise
    controller.abort()
    release.resolve()
    expect(await outcome).toBe('aborted')
    expect(cloneAborted).toBe(true)
    await service.drain()
    await expect(lstat(cloneRoot)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(lstat(join(root, 'skills/alpha'))).rejects.toMatchObject({ code: 'ENOENT' })
  }
)

it('checks shutdown after copying staged files and before committing an import', async () => {
  await setup()
  const source = join(root, 'source')
  await mkdir(source)
  await writeFile(join(source, 'SKILL.md'), skillMarkdown('alpha', 'Alpha'))
  const controller = new AbortController()
  const actual = copying.cpTree
  vi.spyOn(copying, 'cpTree').mockImplementation(async (...args) => {
    const result = await actual(...args)
    if (args[1].includes('.import-')) controller.abort()
    return result
  })
  const service = placementService(
    defaultState,
    async () => ({}),
    () => {},
    controller.signal
  )
  await expect(
    service.api.addSkills({ kind: 'folder', location: source }, ['alpha'], [])
  ).rejects.toThrow()
  await service.drain()
  expect(await readdir(join(root, 'skills'))).toEqual([])
  expect(await readFile(join(source, 'SKILL.md'), 'utf8')).toContain('name: alpha')
})
