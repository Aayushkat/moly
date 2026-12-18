import {
  chmodSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { readLibraryIndex, writeLibraryIndex } from '../../../src/main/skills/library-index'
import { tempRoot } from '../../fixtures/skills'

let library: string
let file: string
const empty = { version: 1 as const, skills: {} }

beforeEach(() => {
  library = tempRoot('moly-library-index')
  file = join(library, '.library.json')
})

describe('library index protection', () => {
  it.each(['{broken', JSON.stringify({ version: 1, skills: { pdf: { hash: 1 } } })])(
    'refuses to replace a damaged index and preserves its bytes: %s',
    async (text) => {
      writeFileSync(file, text)
      await expect(writeLibraryIndex(library, empty)).rejects.toThrow(file)
      expect(readFileSync(file, 'utf8')).toBe(text)
      expect(readdirSync(library)).toEqual(['.library.json'])
    }
  )

  it('refuses to replace an unreadable index and preserves its bytes and permissions', async () => {
    const text = `${JSON.stringify(empty)}\n`
    writeFileSync(file, text)
    chmodSync(file, 0o000)
    try {
      await expect(readLibraryIndex(library)).rejects.toThrow(file)
      await expect(writeLibraryIndex(library, empty)).rejects.toThrow(file)
      expect(lstatSync(file).mode & 0o777).toBe(0o000)
      expect(readdirSync(library)).toEqual(['.library.json'])
    } finally {
      chmodSync(file, 0o600)
    }
    expect(readFileSync(file, 'utf8')).toBe(text)
  })

  describe.each(['dangling', 'readable'] as const)('%s link', (kind) => {
    beforeEach(() => {
      const target = join(library, 'target.json')
      if (kind === 'readable') writeFileSync(target, JSON.stringify(empty))
      symlinkSync('target.json', file)
    })

    it('refuses to read it as a library', async () => {
      await expect(readLibraryIndex(library)).rejects.toThrow(file)
      expect(readlinkSync(file)).toBe('target.json')
    })

    it('refuses to replace it and preserves the link and its target', async () => {
      await expect(writeLibraryIndex(library, empty)).rejects.toThrow(file)
      expect(readlinkSync(file)).toBe('target.json')
      expect(readdirSync(library)).toEqual(
        kind === 'readable' ? ['.library.json', 'target.json'] : ['.library.json']
      )
      if (kind === 'readable') {
        expect(readFileSync(join(library, 'target.json'), 'utf8')).toBe(JSON.stringify(empty))
      }
    })
  })

  it('replaces a valid index with a different valid index', async () => {
    await writeLibraryIndex(library, empty)
    const index = {
      version: 1 as const,
      skills: {
        pdf: {
          source: { kind: 'folder' as const, path: '/tmp/pdf' },
          hash: 'h1',
          tags: [],
          addedAt: '2026-11-14T00:00:00.000Z'
        }
      }
    }
    await writeLibraryIndex(library, index)
    expect(await readLibraryIndex(library)).toEqual(index)
  })
})

it.each(['auto', 'notify', 'off'])('round-trips the skill update mode %s', async (mode) => {
  writeFileSync(file, JSON.stringify({ ...empty, updateMode: mode }))
  expect((await readLibraryIndex(library)).updateMode).toBe(mode)
})
it.each([['auto'], {}, true, 'always'])('rejects an invalid skill update mode %j', async (mode) => {
  writeFileSync(file, JSON.stringify({ ...empty, updateMode: mode }))
  await expect(readLibraryIndex(library)).rejects.toThrow('damaged')
})
