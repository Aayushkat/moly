import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as checkpoint from '../../src/main/frontend/checkpoint'
import { FrontendTurns } from '../../src/main/frontend/frontend-turns'
import { StateStore } from '../../src/main/store'
import {
  MAX_TURN_FILES,
  MAX_TURNS_PER_TASK,
  type FrontendTurn
} from '../../src/shared/frontend-mode'
import type { BeforeDispatchHandler, TurnEnd, WriteOverlap } from '../../src/shared/types'
import { t } from '../../src/renderer/src/strings/t'
import { fixtureGitEnv, runGit } from '../fixtures/git'
import { sessionOf, taskOf } from '../fixtures/session'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

interface Setup {
  turns: FrontendTurns
  store: StateStore
  tree: string
  checkpointsDir: string
  working: Set<string>
  busy: { label: string | null }
  startBatch(sessionId?: string): Promise<void>
  endBatch(finalMessage?: string, sessionId?: string): Promise<void>
  overlap(overlap: WriteOverlap): void
  put(path: string, text: string): Promise<void>
  read(path: string): Promise<string | null>
}

async function setup(): Promise<Setup> {
  const root = await mkdtemp(join(tmpdir(), 'moly-turns-'))
  const tree = join(root, 'tree')
  const env = fixtureGitEnv(root)
  await mkdir(tree)
  await runGit(env, tree, 'init', '-q')
  await writeFile(join(tree, 'README.md'), 'readme\n')
  await writeFile(join(tree, 'a.txt'), 'a\n')
  await runGit(env, tree, 'add', '.')
  await runGit(env, tree, 'commit', '-qm', 'initial')
  const store = new StateStore(join(root, 'state.json'))
  store.update((draft) => {
    draft.projects.push({
      id: 'project',
      spaceId: draft.spaces[0].id,
      name: 'repo',
      slug: 'repo',
      repoPath: tree,
      overrides: {}
    })
    draft.tasks.push(taskOf('task', { worktreePath: tree }))
    draft.sessions.push(
      sessionOf('front', { taskId: 'task', frontend: true }),
      sessionOf('main', { taskId: 'task' })
    )
  })
  cleanups.push(async () => {
    await store.flush()
    await rm(root, { recursive: true, force: true })
  })
  const handlers: {
    before: BeforeDispatchHandler[]
    end: ((event: TurnEnd) => void | Promise<void>)[]
    overlap: ((overlap: WriteOverlap) => void)[]
  } = { before: [], end: [], overlap: [] }
  const working = new Set<string>()
  const busy: { label: string | null } = { label: null }
  const checkpointsDir = join(root, 'checkpoints')
  const turns = new FrontendTurns({
    store,
    checkpointsDir,
    gitEnv: async () => env,
    sessions: {
      beforeTurn: () => () => {},
      beforeDispatch: (cb) => {
        handlers.before.push(cb)
        return () => {}
      },
      onTurnEnd: (cb) => {
        handlers.end.push(cb)
        return () => {}
      },
      onOverlap: (cb) => {
        handlers.overlap.push(cb)
        return () => {}
      },
      isWorking: (sessionId) => working.has(sessionId),
      withTaskWrite: async (_taskId, fn) => {
        if (busy.label) throw new Error(t('writes.busy', { label: busy.label }))
        return fn()
      }
    }
  })
  return {
    turns,
    store,
    tree,
    checkpointsDir,
    working,
    busy,
    startBatch: async (sessionId = 'front') => {
      for (const handler of handlers.before) await handler(sessionId, [])
    },
    endBatch: async (finalMessage = 'Done.\nMore.', sessionId = 'front') => {
      for (const handler of handlers.end)
        await handler({
          started: true,
          sessionId,
          origins: ['user'],
          stopReason: 'end_turn',
          error: null,
          finalMessage
        })
    },
    overlap: (overlap) => handlers.overlap.forEach((handler) => handler(overlap)),
    put: (path, text) => writeFile(join(tree, path), text),
    read: async (path) => readFile(join(tree, path), 'utf8').catch(() => null)
  }
}

const turnsOf = (s: Setup): FrontendTurn[] => s.store.get().frontendTurns

const manifestsOf = async (s: Setup): Promise<string[]> =>
  (await readdir(join(s.checkpointsDir, 'task'))).filter((name) => name.endsWith('.json')).sort()

// Fills the task's history up to the cap with copies of its one sealed turn.
const fillHistory = (s: Setup): void => {
  const [first] = turnsOf(s)
  const { after } = first
  if (after === null) throw new Error('Expected a sealed turn')
  s.store.update((draft) => {
    for (let i = 1; i < MAX_TURNS_PER_TASK; i++)
      draft.frontendTurns.push({ ...first, id: `copy-${i}`, before: after })
  })
}

describe('frontend turns', () => {
  it('a frontend turn that writes a.txt, adds b.txt and removes README.md is recorded; a normal session records nothing', async () => {
    const s = await setup()
    await s.startBatch('main')
    await s.endBatch('ignored', 'main')
    expect(turnsOf(s)).toEqual([])

    await s.startBatch()
    await s.put('a.txt', 'changed\n')
    await s.put('b.txt', 'b\n')
    await rm(join(s.tree, 'README.md'))
    await s.endBatch('Moved the button.\nSecond line.')
    const [turn] = turnsOf(s)
    expect(turn).toMatchObject({
      taskId: 'task',
      sessionId: 'front',
      reply: 'Moved the button.',
      stopReason: 'end_turn',
      error: null,
      tooMany: null,
      revertedAt: null
    })
    expect(turn.endedAt).not.toBeNull()
    expect(turn.files.map((file) => file.path).sort()).toEqual(['README.md', 'a.txt', 'b.txt'])
  })

  it('a session still working after the turn ends keeps the record open; the next turn end closes it with the tail writes', async () => {
    const s = await setup()
    await s.startBatch()
    await s.put('a.txt', 'first\n')
    s.working.add('front')
    await s.endBatch()
    expect(turnsOf(s)[0]).toMatchObject({ after: null, endedAt: null })
    await s.put('b.txt', 'tail\n')
    s.working.delete('front')
    await s.endBatch('Tail done.')
    const [turn] = turnsOf(s)
    expect(turnsOf(s)).toHaveLength(1)
    expect(turn.after).not.toBeNull()
    expect(turn.files.map((file) => file.path).sort()).toEqual(['a.txt', 'b.txt'])
  })

  it('a second batch sent during the autonomous tail joins the open record', async () => {
    const s = await setup()
    await s.startBatch()
    s.working.add('front')
    await s.endBatch()
    await s.startBatch()
    expect(turnsOf(s)).toHaveLength(1)
  })

  it('a batch cancelled while its checkpoint is being saved leaves no open record', async () => {
    const s = await setup()
    const real = checkpoint.snapshot
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.spyOn(checkpoint, 'snapshot').mockImplementationOnce(async (...args) => {
      await gate
      return real(...args)
    })
    const starting = s.startBatch()
    await s.endBatch('Cancelled.')
    release()
    await starting
    expect(turnsOf(s)).toEqual([])
    await s.startBatch()
    expect(turnsOf(s)).toHaveLength(1)
    expect(await manifestsOf(s)).toEqual([`${turnsOf(s)[0].before}.json`])
  })

  it('a failing snapshot rejects with the checkpoint message and records nothing', async () => {
    const s = await setup()
    vi.spyOn(checkpoint, 'snapshot').mockRejectedValueOnce(new Error('disk full'))
    await expect(s.startBatch()).rejects.toThrow(
      'Could not save a checkpoint before the batch: disk full'
    )
    expect(turnsOf(s)).toEqual([])
  })

  it('revert restores a modified, added and removed file; a file dirty before the batch keeps its bytes', async () => {
    const s = await setup()
    await s.put('a.txt', 'dirty before\n')
    await s.startBatch()
    await s.put('a.txt', 'changed\n')
    await s.put('b.txt', 'b\n')
    await rm(join(s.tree, 'README.md'))
    await s.endBatch()
    await s.turns.revert('task', turnsOf(s)[0].id)
    expect(await s.read('a.txt')).toBe('dirty before\n')
    expect(await s.read('b.txt')).toBeNull()
    expect(await s.read('README.md')).toBe('readme\n')
    expect(turnsOf(s)[0].revertedAt).not.toBeNull()
    await expect(s.turns.revert('task', turnsOf(s)[0].id)).rejects.toThrow(
      'This batch cannot be reverted'
    )
  })

  it("revert during another session's turn rejects with the busy message; afterwards it restores", async () => {
    const s = await setup()
    await s.startBatch()
    await s.put('b.txt', 'b\n')
    await s.endBatch()
    s.busy.label = 'Claude'
    await expect(s.turns.revert('task', turnsOf(s)[0].id)).rejects.toThrow(
      t('writes.busy', { label: 'Claude' })
    )
    expect(await s.read('b.txt')).toBe('b\n')
    s.busy.label = null
    await s.turns.revert('task', turnsOf(s)[0].id)
    expect(await s.read('b.txt')).toBeNull()
  })

  it('a file edited after the batch refuses the revert, names the file and writes nothing', async () => {
    const s = await setup()
    await s.startBatch()
    await s.put('a.txt', 'changed\n')
    await s.put('b.txt', 'b\n')
    await s.endBatch()
    await s.put('b.txt', 'edited later\n')
    await expect(s.turns.revert('task', turnsOf(s)[0].id)).rejects.toThrow(
      'These files changed after the batch, so nothing was reverted: b.txt'
    )
    expect(await s.read('a.txt')).toBe('changed\n')
    expect(await s.read('b.txt')).toBe('edited later\n')
    expect(turnsOf(s)[0].revertedAt).toBeNull()
  })

  it('an overlap during the record adds the label once', async () => {
    const s = await setup()
    s.overlap({ holderId: 'front', sessionId: 'main' })
    expect(turnsOf(s)).toEqual([])
    await s.startBatch()
    s.overlap({ holderId: 'front', sessionId: 'main' })
    s.overlap({ holderId: 'front', sessionId: 'main' })
    expect(turnsOf(s)[0].overlap).toEqual(['New session'])
  })

  it('closeInterrupted closes an open record as interrupted and leaves closed ones', async () => {
    const s = await setup()
    await s.startBatch()
    await s.endBatch()
    await s.startBatch()
    s.turns.closeInterrupted()
    const [done, open] = turnsOf(s)
    expect(done.error).toBeNull()
    expect(open).toMatchObject({ after: null, error: 'The app closed during this batch' })
    expect(open.endedAt).not.toBeNull()
  })

  it('21 turns keep the newest 20', async () => {
    const s = await setup()
    for (let i = 0; i < 21; i++) {
      await s.startBatch()
      await s.endBatch(`turn ${i}`)
    }
    const kept = turnsOf(s)
    expect(kept).toHaveLength(20)
    expect(kept.map(({ reply }) => reply)[0]).toBe('turn 1')
  })

  it('turns dropped past the newest 20 take their manifests and private objects; objects a kept turn shares stay', async () => {
    const s = await setup()
    await s.put('a.txt', 'start\n')
    await s.startBatch()
    await s.put('a.txt', 'turn 0\n')
    await s.endBatch('turn 0')
    const [first] = turnsOf(s)
    fillHistory(s)
    await s.startBatch()
    await s.put('a.txt', 'turn 20\n')
    await s.endBatch('turn 20')
    const kept = turnsOf(s)
    expect(kept).toHaveLength(MAX_TURNS_PER_TASK)
    expect(kept.map(({ id }) => id)).not.toContain(first.id)
    await s.turns.revert('task', kept[kept.length - 1].id)
    expect(await s.read('a.txt')).toBe('turn 0\n')
    expect(await manifestsOf(s)).toEqual(
      [...new Set(kept.flatMap(({ before, after }) => [`${before}.json`, `${after}.json`]))].sort()
    )
    const object = (text: string): string => {
      const blob = createHash('sha1').update(`blob ${text.length}\0${text}`).digest('hex')
      return join(s.checkpointsDir, 'task', 'objects', blob.slice(0, 2), blob.slice(2))
    }
    await expect(stat(object('start\n'))).rejects.toThrow()
    await stat(object('turn 0\n'))
  })

  it('checkpoint work of a task waits for its running prune', async () => {
    const s = await setup()
    await s.startBatch()
    await s.endBatch()
    fillHistory(s)
    const real = checkpoint.pruneCheckpoints
    let entered: () => void = () => {}
    let release: () => void = () => {}
    const pruning = new Promise<void>((resolve) => {
      entered = resolve
    })
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.spyOn(checkpoint, 'pruneCheckpoints').mockImplementationOnce(async (...args) => {
      entered()
      await gate
      return real(...args)
    })
    await s.startBatch()
    await pruning
    const reads = vi.spyOn(checkpoint, 'readManifest')
    const ending = s.endBatch()
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(reads).not.toHaveBeenCalled()
    release()
    await ending
    expect(reads).toHaveBeenCalled()
    expect(turnsOf(s)[turnsOf(s).length - 1].after).not.toBeNull()
  })

  it('more than 200 changed files record tooMany and no files, and cannot be reverted', async () => {
    const s = await setup()
    await s.startBatch()
    await Promise.all(
      Array.from({ length: MAX_TURN_FILES + 1 }, (_, i) => s.put(`f${i}.txt`, `${i}\n`))
    )
    await s.endBatch()
    expect(turnsOf(s)[0]).toMatchObject({ tooMany: MAX_TURN_FILES + 1, files: [] })
    await expect(s.turns.revert('task', turnsOf(s)[0].id)).rejects.toThrow(
      'This batch cannot be reverted'
    )
  })

  it('forget drops the task records and its checkpoint directory', async () => {
    const s = await setup()
    await s.startBatch()
    await s.endBatch()
    await s.turns.forget('task')
    expect(turnsOf(s)).toEqual([])
    await expect(stat(join(s.checkpointsDir, 'task'))).rejects.toThrow()
  })
})
