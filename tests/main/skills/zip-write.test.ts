import { execFile } from 'node:child_process'
import { chmod, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, it, vi } from 'vitest'
import * as fsSafe from '../../../src/main/config/fs-safe'
import { extractSkillZip } from '../../../src/main/skills/sources/zip'
import { writeSkillZip, ZipTooLarge } from '../../../src/main/skills/sources/zip-write'
import { tempRoot } from '../../fixtures/skills'
import { onMac } from '../../fixtures/platform'

async function seedTree(): Promise<string> {
  const root = join(tempRoot('zip-write'), 'content')
  await mkdir(join(root, 'alpha', 'scripts', 'nested'), { recursive: true })
  await mkdir(join(root, 'alpha', 'empty'))
  await mkdir(join(root, 'beta'))
  await writeFile(join(root, 'alpha', 'SKILL.md'), '# Alpha\n'.repeat(200))
  await writeFile(join(root, 'alpha', 'scripts', 'run.sh'), '#!/bin/sh\necho hi\n')
  await chmod(join(root, 'alpha', 'scripts', 'run.sh'), 0o755)
  await writeFile(join(root, 'alpha', 'scripts', 'nested', 'grüße.txt'), 'hallo')
  await writeFile(join(root, 'alpha', 'blank.txt'), '')
  await writeFile(join(root, 'beta', 'SKILL.md'), '# Beta')
  await writeFile(join(root, 'not-selected.txt'), 'skip')
  return root
}

it('writes folders and files that the skill importer reads back unchanged', async () => {
  const root = await seedTree()
  const archive = join(root, '..', 'skills.zip')
  await writeSkillZip(archive, root, ['beta', 'alpha'])
  const out = join(root, '..', 'out')
  await extractSkillZip(archive, out)
  expect(await readdir(out)).toEqual(['alpha', 'beta'])
  expect(await readdir(join(out, 'alpha', 'empty'))).toEqual([])
  for (const file of [
    'alpha/SKILL.md',
    'alpha/blank.txt',
    'alpha/scripts/run.sh',
    'alpha/scripts/nested/grüße.txt',
    'beta/SKILL.md'
  ]) {
    expect(await readFile(join(out, file))).toEqual(await readFile(join(root, file)))
  }
  expect((await stat(join(out, 'alpha/scripts/run.sh'))).mode & 0o100).toBe(0o100)
  expect((await stat(join(out, 'beta/SKILL.md'))).mode & 0o100).toBe(0)
})

it.runIf(onMac)(
  'passes the system unzip test and gives the same bytes for the same tree',
  async () => {
    const root = await seedTree()
    const first = join(root, '..', 'first.zip')
    const second = join(root, '..', 'second.zip')
    await writeSkillZip(first, root, ['alpha', 'beta'])
    await writeSkillZip(second, root, ['alpha', 'beta'])
    await promisify(execFile)('/usr/bin/unzip', ['-tq', first])
    expect(await readFile(second)).toEqual(await readFile(first))
  }
)

it('stops before the first entry once aborted', async () => {
  const root = await seedTree()
  const controller = new AbortController()
  controller.abort()
  await expect(
    writeSkillZip(join(root, '..', 'a.zip'), root, ['alpha'], controller.signal)
  ).rejects.toMatchObject({ name: 'AbortError' })
})

it('refuses 65535 entries, which the plain zip format cannot count', async () => {
  const root = tempRoot('zip-write-count')
  vi.spyOn(fsSafe, 'walk').mockResolvedValueOnce(
    Array.from({ length: 65534 }, (_, i) => ({ path: join(root, 'alpha', `f${i}`), type: 'file' }))
  )
  await expect(writeSkillZip(join(root, 'a.zip'), root, ['alpha'])).rejects.toBeInstanceOf(
    ZipTooLarge
  )
})
