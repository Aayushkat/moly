import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { findReal } from '../../../src/main/guards/real-program'
import { onMac } from '../../fixtures/platform'

// findReal is the macOS lookup; Windows looks programs up with findCli.

let root: string, shims: string, bin: string

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'moly-real-program-')))
  shims = join(root, 'shims')
  bin = join(root, 'bin')
  for (const dir of [shims, bin]) {
    await mkdir(dir)
    await writeFile(join(dir, 'gh'), '#!/bin/sh\n', { mode: 0o755 })
  }
})
afterEach(() => rm(root, { recursive: true, force: true }))

it.runIf(onMac)('skips the launchers folder however PATH spells it', async () => {
  await symlink(shims, join(root, 'linked'))
  const path = [join(root, 'linked'), `${shims}/.`, `${bin}/../shims`, bin].join(':')
  expect(findReal('gh', path, shims)).toBe(join(bin, 'gh'))
})

it.runIf(onMac)(
  'skips folders without an executable regular file and missing folders',
  async () => {
    const plain = join(root, 'plain')
    await mkdir(plain)
    await writeFile(join(plain, 'gh'), '', { mode: 0o644 })
    await mkdir(join(root, 'dir', 'gh'), { recursive: true })
    const path = [join(root, 'missing'), plain, join(root, 'dir'), bin].join(':')
    expect(findReal('gh', path, shims)).toBe(join(bin, 'gh'))
    expect(findReal('gh', [plain, join(root, 'dir')].join(':'), shims)).toBeNull()
  }
)

it.runIf(onMac)('reads PATH fields as sh does', () => {
  expect(findReal('gh', '', shims)).toBeNull()
  expect(findReal('gh', `${shims}:`, shims)).toBeNull()
  expect(findReal('gh', `${shims}::${bin}`, shims)).toBe(join(bin, 'gh'))
})
