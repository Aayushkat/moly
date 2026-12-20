import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { claudePrecomputeAllowed } from '../../../src/main/claude/precompute-compaction'

let root: string
let config: string
let worktree: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'moly-precompute-'))
  config = join(root, 'config')
  worktree = join(root, 'worktree')
  await mkdir(config)
  await mkdir(join(worktree, '.claude'), { recursive: true })
})

afterEach(() => rm(root, { recursive: true, force: true }))

const allowed = (): Promise<boolean> => claudePrecomputeAllowed(config, worktree)

describe('claudePrecomputeAllowed', () => {
  it('allows it when no file sets it, or one sets it to true', async () => {
    expect(await allowed()).toBe(true)
    await writeFile(join(config, 'settings.json'), '{"precomputeCompactionEnabled":true}')
    expect(await allowed()).toBe(true)
  })

  it.each([
    [() => join(config, 'settings.json')],
    [() => join(worktree, '.claude', 'settings.json')],
    [() => join(worktree, '.claude', 'settings.local.json')]
  ])('keeps it off when a settings file sets it to false', async (file) => {
    await writeFile(file(), '{"precomputeCompactionEnabled":false}')
    expect(await allowed()).toBe(false)
  })

  it('keeps it off when a settings file is malformed or cannot be read', async () => {
    await writeFile(join(config, 'settings.json'), '{"precompute')
    expect(await allowed()).toBe(false)
    await rm(join(config, 'settings.json'))
    await mkdir(join(worktree, '.claude', 'settings.json'))
    expect(await allowed()).toBe(false)
  })
})
