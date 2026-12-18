import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { TOOL_OUTPUT_LIMIT } from '../../src/shared/tool-output'
import { readFileTail } from '../../src/main/agents/task-output'
import { t } from '../../src/renderer/src/strings/t'

let dir = ''
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'task-output-'))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

it('reads a small file whole, and a file not yet written as no output', async () => {
  await writeFile(join(dir, 'out'), 'a\nb\n')
  expect(await readFileTail(join(dir, 'out'))).toBe('a\nb\n')
  expect(await readFileTail(join(dir, 'missing'))).toBe('')
})

it('reads only the end of a large file, from a whole line', async () => {
  const line = `${'x'.repeat(99)}\n`
  const lines = Array.from({ length: 2000 }, (_, index) => `${index}`.padEnd(99, '.') + '\n')
  await writeFile(join(dir, 'out'), line + lines.join(''))
  const tail = await readFileTail(join(dir, 'out'))
  expect(tail.length).toBeLessThanOrEqual(TOOL_OUTPUT_LIMIT)
  expect(tail.endsWith(lines[1999])).toBe(true)
  expect(tail.startsWith(lines[1999 - tail.split('\n').length + 2])).toBe(true)
})

it('refuses a path that is not a regular file', async () => {
  await mkdir(join(dir, 'folder'))
  await expect(readFileTail(join(dir, 'folder'))).rejects.toThrow(t('errors.taskOutputUnreadable'))
})

it('refuses a named pipe without waiting for a writer', async () => {
  const file = join(dir, 'pipe')
  execFileSync('mkfifo', [file])
  await expect(readFileTail(file)).rejects.toThrow(t('errors.taskOutputUnreadable'))
})
