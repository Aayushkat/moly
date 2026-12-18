import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { realWithin } from '../../src/main/path-check'

let sandbox: string
let root: string

beforeEach(async () => {
  sandbox = await realpath(await mkdtemp(join(tmpdir(), 'moly-path-check-')))
  root = join(sandbox, 'root')
  await mkdir(root)
})

afterEach(async () => {
  await rm(sandbox, { recursive: true, force: true })
})

it('realWithin refuses a link inside the root that points outside and keeps a plain file', async () => {
  await mkdir(join(sandbox, 'outside'))
  await symlink(join(sandbox, 'outside'), join(root, 'link'))
  await writeFile(join(root, 'file'), '')
  expect(await realWithin(join(root, 'link'), root)).toBeNull()
  expect(await realWithin(join(root, 'file'), root)).toBe(join(root, 'file'))
})

it('realWithin rejects with the realpath error', async () => {
  await expect(realWithin(join(root, 'gone'), root)).rejects.toMatchObject({ code: 'ENOENT' })
})
