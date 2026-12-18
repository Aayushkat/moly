import { expect, it } from 'vitest'
import { measureStorage, type DiskEntry, type StorageFs } from '../../src/main/storage/measure'
import { STORAGE_KEYS, type StorageKey } from '../../src/shared/storage'

type Tree = { [name: string]: Tree | number }

function fakeFs(root: Tree): StorageFs {
  return {
    async entries(dir): Promise<DiskEntry[] | null> {
      let node: Tree | number | undefined = root
      for (const part of dir.split('/').filter(Boolean)) {
        node = typeof node === 'object' ? node[part] : undefined
      }
      if (typeof node !== 'object') return null
      return Object.entries(node).map(([name, child]) =>
        typeof child === 'number'
          ? { name, kind: 'file', bytes: child, modifiedMs: 0 }
          : { name, kind: 'dir' }
      )
    }
  }
}

const folders: Record<StorageKey, string[]> = {
  worktrees: ['/moly/worktrees'],
  chats: ['/moly/accounts'],
  checkpoints: ['/data/checkpoints', '/data/prompt-images'],
  claudeProjects: ['/home/.claude/projects'],
  codexSessions: ['/home/.codex/sessions']
}

it('adds up every file under each kind, nested folders included', async () => {
  const fs = fakeFs({
    moly: {
      worktrees: {
        a: { node_modules: { pkg: { 'index.js': 700 } }, 'main.ts': 50 },
        b: { x: 250 }
      },
      accounts: { claude: { projects: { chat: { 'one.jsonl': 400, 'two.jsonl': 100 } } } }
    },
    data: { checkpoints: { c1: 30 }, 'prompt-images': { 'i.png': 20 } },
    home: {
      '.claude': { projects: { p: { 's.jsonl': 6000 } } },
      '.codex': { sessions: { '2026': { 'r.jsonl': 1200 } } }
    }
  })
  expect((await measureStorage(fs, folders)).bytes).toEqual({
    worktrees: 1000,
    chats: 500,
    checkpoints: 50,
    claudeProjects: 6000,
    codexSessions: 1200
  })
})

it('counts a folder that does not exist as empty', async () => {
  const { bytes } = await measureStorage(fakeFs({}), folders)
  expect(STORAGE_KEYS.map((key) => bytes[key])).toEqual([0, 0, 0, 0, 0])
})

it('leaves out only the kind that cannot be read and reports why', async () => {
  const inner = fakeFs({ moly: { accounts: { 'a.jsonl': 400 } } })
  const fs: StorageFs = {
    entries: (dir) =>
      dir === '/moly/worktrees'
        ? Promise.reject(Object.assign(new Error('denied'), { code: 'EACCES' }))
        : inner.entries(dir)
  }
  const { bytes, errors } = await measureStorage(fs, folders)
  expect(bytes.chats).toBe(400)
  expect(bytes).not.toHaveProperty('worktrees')
  expect(errors).toHaveLength(1)
})

it('reads one folder at a time', async () => {
  const inner = fakeFs({
    moly: { worktrees: { a: { x: 1 }, b: { x: 1 }, c: { x: 1 } }, accounts: { d: { x: 1 } } }
  })
  let active = 0
  let peak = 0
  const fs: StorageFs = {
    async entries(dir) {
      peak = Math.max(peak, ++active)
      await Promise.resolve()
      active--
      return inner.entries(dir)
    }
  }
  await measureStorage(fs, folders)
  expect(peak).toBe(1)
})
