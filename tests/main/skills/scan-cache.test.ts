import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { skillsScanCache } from '../../../src/main/skills/scan-cache'
import type { SkillsSnapshot } from '../../../src/shared/types'
import { OLD_SHAPE_SCOPES, target, tempRoot } from '../../fixtures/skills'

const snapshot: SkillsSnapshot = {
  skills: [
    {
      name: 'alpha',
      description: 'Review',
      tags: [],
      source: { kind: 'folder', path: '/a' },
      addedAt: '2026-11-14T00:00:00.000Z'
    }
  ],
  scopes: [],
  presets: [],
  skillFlows: [],
  packs: [
    {
      id: 'single',
      kind: 'single',
      name: 'Single skills',
      source: '/claude/skills',
      skills: [
        { name: 'lone', description: 'Alone', path: '/s/lone', size: 9, estimatedTokens: 15 }
      ],
      size: 9,
      oldVersionsSize: 0
    }
  ],
  packErrors: []
}

function setup(scan = vi.fn(async () => snapshot)): {
  file: string
  scan: typeof scan
  cache: ReturnType<typeof skillsScanCache>
} {
  const file = join(tempRoot('scan-cache'), 'data', 'skills-scan.json')
  return { file, scan, cache: skillsScanCache({ file: () => file, scan, onOpen: () => undefined }) }
}

it('has nothing cached before the first scan', async () => {
  const { cache, scan } = setup()
  expect(await cache.cached()).toBeNull()
  expect(scan).not.toHaveBeenCalled()
})

it('peeks at the saved scan without telling the screen opened', async () => {
  const { file, scan } = setup()
  await skillsScanCache({ file: () => file, scan, onOpen: () => undefined }).read()
  const onOpen = vi.fn()
  const cache = skillsScanCache({ file: () => file, scan, onOpen })
  expect(await cache.peek()).toEqual(snapshot)
  expect(onOpen).not.toHaveBeenCalled()
  await cache.cached()
  expect(onOpen).toHaveBeenCalledOnce()
})

it('returns the last scan without scanning again', async () => {
  const { cache, scan, file } = setup()
  await cache.read()
  expect(
    await skillsScanCache({ file: () => file, scan, onOpen: () => undefined }).cached()
  ).toEqual(snapshot)
  expect(scan).toHaveBeenCalledOnce()
})

it('joins a running scan instead of starting another', async () => {
  const running = Promise.withResolvers<SkillsSnapshot>()
  const { cache, scan } = setup(vi.fn(() => running.promise))
  const first = cache.refresh()
  const second = cache.refresh()
  expect(scan).toHaveBeenCalledOnce()
  running.resolve(snapshot)
  expect(await first).toEqual(snapshot)
  expect(await second).toEqual(snapshot)
  await cache.refresh()
  expect(scan).toHaveBeenCalledTimes(2)
})

it('allows a new scan after one fails and keeps the old cache', async () => {
  const scan = vi.fn(async () => snapshot)
  const { cache } = setup(scan)
  await cache.refresh()
  scan.mockRejectedValueOnce(new Error('disk gone'))
  await expect(cache.refresh()).rejects.toThrow('disk gone')
  expect(await cache.cached()).toEqual(snapshot)
  await expect(cache.refresh()).resolves.toEqual(snapshot)
})

it('treats a damaged or outdated cache file as empty', async () => {
  const { cache, file } = setup()
  await mkdir(join(file, '..'), { recursive: true })
  await writeFile(file, '{not json')
  expect(await cache.cached()).toBeNull()
  await writeFile(file, JSON.stringify({ version: 0, snapshot }))
  expect(await cache.cached()).toBeNull()
  await writeFile(file, JSON.stringify({ version: 2, snapshot: { skills: 1 } }))
  expect(await cache.cached()).toBeNull()
})

it('reads a 190-entry cache without scanning', async () => {
  const big: SkillsSnapshot = {
    ...snapshot,
    skills: Array.from({ length: 190 }, (_, index) => ({
      ...snapshot.skills[0],
      name: `skill-${index}`
    }))
  }
  const { cache, file, scan } = setup(vi.fn(async () => big))
  await cache.read()
  expect(
    await skillsScanCache({ file: () => file, scan, onOpen: () => undefined }).cached()
  ).toEqual(big)
  expect(scan).toHaveBeenCalledOnce()
})

it('lets a read wait for a running scan so scans never overlap', async () => {
  const first = Promise.withResolvers<SkillsSnapshot>()
  const scan = vi.fn<() => Promise<SkillsSnapshot>>().mockReturnValueOnce(first.promise)
  scan.mockResolvedValue(snapshot)
  const { cache } = setup(scan)
  const refreshed = cache.refresh()
  const read = cache.read()
  await Promise.resolve()
  expect(scan).toHaveBeenCalledOnce()
  first.resolve(snapshot)
  await refreshed
  await read
  expect(scan).toHaveBeenCalledTimes(2)
})

it('ignores a cache written before targets carried links, suites, synced and legacy', async () => {
  const { cache, file } = setup()
  await mkdir(join(file, '..'), { recursive: true })
  const old = { ...snapshot, scopes: OLD_SHAPE_SCOPES }
  await writeFile(file, JSON.stringify({ version: 1, snapshot: old }))
  expect(await cache.cached()).toBeNull()
  await writeFile(file, JSON.stringify({ version: 2, snapshot: old }))
  expect(await cache.cached()).toBeNull()
  const nameless = {
    ...snapshot,
    scopes: [{ ...OLD_SHAPE_SCOPES[0], targets: [{ ...target('x', 'claude', '/s'), id: 7 }] }]
  }
  await writeFile(file, JSON.stringify({ version: 2, snapshot: nameless }))
  expect(await cache.cached()).toBeNull()
})

it('still returns the scan and logs when the cache cannot be written', async () => {
  const { cache, file, scan } = setup()
  await mkdir(join(file, '..', '..'), { recursive: true })
  await writeFile(join(file, '..'), 'not a folder')
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  await expect(cache.read()).resolves.toEqual(snapshot)
  await expect(cache.refresh()).resolves.toEqual(snapshot)
  expect(log).toHaveBeenCalledWith('Saving the skills scan cache failed', expect.any(Error))
  expect(scan).toHaveBeenCalledTimes(2)
  log.mockRestore()
})

it('ignores a cache written before snapshots carried packs, skill flows and skill dates, or with a damaged pack or pack errors', async () => {
  const { cache, file } = setup()
  await mkdir(join(file, '..'), { recursive: true })
  const { packs, ...packless } = snapshot
  await writeFile(file, JSON.stringify({ version: 2, snapshot: packless }))
  expect(await cache.cached()).toBeNull()
  await writeFile(file, JSON.stringify({ version: 3, snapshot: packless }))
  expect(await cache.cached()).toBeNull()
  await writeFile(file, JSON.stringify({ version: 3, snapshot }))
  expect(await cache.cached()).toBeNull()
  await writeFile(file, JSON.stringify({ version: 4, snapshot }))
  expect(await cache.cached()).toBeNull()
  await writeFile(
    file,
    JSON.stringify({ version: 5, snapshot: { ...snapshot, skillFlows: undefined } })
  )
  expect(await cache.cached()).toBeNull()
  const unsized = { ...packs[0], size: '9' }
  await writeFile(file, JSON.stringify({ version: 5, snapshot: { ...snapshot, packs: [unsized] } }))
  expect(await cache.cached()).toBeNull()
  const tokenless = { ...packs[0], skills: [{ ...packs[0].skills[0], estimatedTokens: null }] }
  await writeFile(
    file,
    JSON.stringify({ version: 5, snapshot: { ...snapshot, packs: [tokenless] } })
  )
  expect(await cache.cached()).toBeNull()
  await writeFile(
    file,
    JSON.stringify({ version: 5, snapshot: { ...snapshot, packErrors: undefined } })
  )
  expect(await cache.cached()).toBeNull()
  await writeFile(file, JSON.stringify({ version: 5, snapshot }))
  expect(await cache.cached()).toEqual(snapshot)
})
