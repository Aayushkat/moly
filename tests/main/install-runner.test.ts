import { dirname } from 'node:path'
import { newJournal } from '../fixtures/install-journal'
import { describe, expect, it } from 'vitest'
import {
  installLayout,
  rollBack,
  type InstallPaths,
  type Journal
} from '../../src/main/self-update/install-plan'
import {
  abandonInstall,
  runInstall,
  type InstallOps
} from '../../src/main/self-update/install-runner'

const PATHS: InstallPaths = {
  app: '/Applications/Moly Lab.app',
  update: '/state/updates/c1/Moly Lab.app',
  state: '/state',
  work: '/work'
}
const AT = installLayout(PATHS)
const COMMIT = 'c1'
const BEFORE = {
  [`${PATHS.app}/binary`]: 'old',
  [`${PATHS.update}/binary`]: 'new',
  '/state/state.json': 'before'
}

class Stopped extends Error {}

// Folders are path prefixes over a map of files. The app the fake starts is judged by its binary:
// 'new' opens its window and writes to the state, 'broken' writes to the state and never opens.
interface Machine {
  fs: Map<string, string>
  ops: InstallOps
  saved: Journal[]
  launched: string[]
  changes: () => number
}

function machine(
  files: Record<string, string>,
  o: { stopAfter?: number; failOn?: string } = {}
): Machine {
  const fs = new Map(Object.entries(files))
  const saved: Journal[] = []
  const launched: string[] = []
  let changes = 0
  const under = (path: string): string[] =>
    [...fs.keys()].filter((key) => key === path || key.startsWith(`${path}/`))
  const change = (name: string, path: string): void => {
    if (o.stopAfter !== undefined && changes >= o.stopAfter) throw new Stopped()
    if (o.failOn === `${name} ${path}`) throw new Error(`${name} failed`)
    changes += 1
  }
  const copy = (from: string, to: string): void => {
    for (const key of under(from)) fs.set(to + key.slice(from.length), fs.get(key) ?? '')
  }
  const remove = (path: string): void => {
    for (const key of under(path)) fs.delete(key)
  }
  const ops: InstallOps = {
    exists: async (path) => {
      change('exists', path)
      return under(path).length > 0
    },
    copy: async (from, to) => {
      change('copy', from)
      copy(from, to)
    },
    move: async (from, to) => {
      change('move', from)
      if (!under(from).length) throw new Error(`no ${from}`)
      copy(from, to)
      remove(from)
    },
    remove: async (path) => {
      change('remove', path)
      remove(path)
    },
    register: async (app) => change('register', app),
    start: async (app, marker) => {
      change('start', app)
      fs.set('/state/state.json', 'written by the new version')
      if (fs.get(`${app}/binary`) !== 'new') return 'did not open its window'
      fs.set(marker, '')
      return null
    },
    launch: (app) => {
      launched.push(app)
    },
    save: async (journal) => {
      change('save', journal.paths.work)
      saved.push(journal)
    }
  }
  return { fs, ops, saved, launched, changes: () => changes }
}

const start = (): Journal => newJournal({ commit: COMMIT, paths: PATHS, helper: 1 })

const files = (fs: Map<string, string>): Record<string, string> => Object.fromEntries(fs)

// The previous app, hidden, and the state copy stay for going back; the state copy holds the update.
const INSTALLED = {
  [`${PATHS.app}/binary`]: 'new',
  '/state/state.json': 'written by the new version',
  [`${AT.kept}/binary`]: 'old',
  [`${AT.stateBackup}/state.json`]: 'before',
  [`${AT.stateBackup}/updates/c1/Moly Lab.app/binary`]: 'new'
}
const ROLLED_BACK = { [`${PATHS.app}/binary`]: 'old', '/state/state.json': 'before' }

describe('runInstall', () => {
  it('copies the state, keeps the previous app, swaps in the update and cleans up once it opens', async () => {
    const m = machine(BEFORE)
    const end = await runInstall(start(), m.ops)
    expect(end).toMatchObject({ phase: 'installed', pending: [] })
    expect(m.saved.at(-1)).toEqual(end)
    expect(files(m.fs)).toEqual(INSTALLED)
    expect(m.saved.map((journal) => journal.pending[0])).toEqual([
      'stage-update',
      'keep-previous',
      'swap',
      'start',
      'finish',
      undefined
    ])
    expect(m.launched).toEqual([])
  })

  it('goes back to the app and state the install kept and opens it', async () => {
    const m = machine(BEFORE)
    const kept = await runInstall(start(), m.ops)
    const back = machine(files(m.fs))
    const end = await runInstall(rollBack(kept), back.ops)
    expect(end).toMatchObject({ phase: 'rolled-back', pending: [] })
    expect(end.reason).toBeUndefined()
    expect(files(back.fs)).toEqual(ROLLED_BACK)
    expect(back.launched).toEqual([PATHS.app])
  })

  it('copies the state again for the next install, not the copy an earlier one kept', async () => {
    const m = machine({
      ...INSTALLED,
      [`${PATHS.app}/binary`]: 'first update',
      '/state/state.json': 'since the first update',
      [`${PATHS.update}/binary`]: 'new'
    })
    await runInstall(start(), m.ops)
    expect(m.fs.get(`${AT.stateBackup}/state.json`)).toBe('since the first update')
    expect(m.fs.get(`${AT.kept}/binary`)).toBe('first update')
  })

  it('puts the previous app and state back when the new build never opens its window', async () => {
    const m = machine({ ...BEFORE, [`${PATHS.update}/binary`]: 'broken' })
    const end = await runInstall(start(), m.ops)
    expect(end).toMatchObject({ phase: 'rolled-back', reason: 'did not open its window' })
    expect(files(m.fs)).toEqual(ROLLED_BACK)
    expect(m.saved.at(-1)).toEqual(end)
    expect(m.launched).toEqual([PATHS.app])
  })

  it('leaves the app and state alone when copying the update fails', async () => {
    const m = machine(BEFORE, { failOn: `copy ${PATHS.update}` })
    const end = await runInstall(start(), m.ops)
    expect(end.phase).toBe('rolled-back')
    expect(end.reason).toBe('Copying the new version next to the app failed: copy failed')
    expect(m.saved.find((journal) => journal.phase === 'rollback')?.pending).toEqual(['clean'])
    expect(files(m.fs)).toEqual(ROLLED_BACK)
    expect(m.launched).toEqual([PATHS.app])
  })

  it('reports a stuck install and opens the app that is there when a rollback step fails', async () => {
    const m = machine(
      { ...BEFORE, [`${PATHS.update}/binary`]: 'broken' },
      { failOn: `move ${AT.previous}` }
    )
    const end = await runInstall(start(), m.ops)
    expect(end.phase).toBe('stuck')
    expect(end.reason).toBe('Putting the previous version back failed: move failed')
    expect(m.fs.get(`${AT.previous}/binary`)).toBe('old')
    expect(m.launched).toEqual([AT.previous])
  })

  it('reports a stuck install when the finished update cannot be cleaned up, without undoing or reopening it', async () => {
    const m = machine(BEFORE, { failOn: `remove ${dirname(PATHS.update)}` })
    const end = await runInstall(start(), m.ops)
    expect(end.phase).toBe('stuck')
    expect(m.fs.get(`${PATHS.app}/binary`)).toBe('new')
    expect(m.launched).toEqual([])
  })

  // The machine stops after each possible change; the next helper resumes from the last journal saved.
  async function stopAndResume(
    before: Record<string, string>
  ): Promise<{ stopped: Map<string, string>[]; ends: Map<string, string>[]; journals: Journal[] }> {
    const total = machine(before)
    await runInstall(start(), total.ops)
    const stopped: Map<string, string>[] = []
    const ends: Map<string, string>[] = []
    const journals: Journal[] = []
    for (let stopAfter = 0; stopAfter < total.changes(); stopAfter += 1) {
      const first = machine(before, { stopAfter })
      await expect(runInstall(start(), first.ops)).rejects.toBeInstanceOf(Stopped)
      stopped.push(new Map(first.fs))
      const second = machine(files(first.fs))
      journals.push(await runInstall(first.saved.at(-1) ?? start(), second.ops))
      ends.push(second.fs)
    }
    return { stopped, ends, journals }
  }

  it('finishes the install after the machine stops at any point', async () => {
    const { stopped, ends } = await stopAndResume(BEFORE)
    for (const end of ends) expect(files(end)).toEqual(INSTALLED)
    // Between moving the old app aside and putting the new one in place, the old one stays openable.
    const between = stopped.find((fs) => !fs.has(`${PATHS.app}/binary`))
    expect(between?.get(`${AT.previous}/binary`)).toBe('old')
  })

  it('finishes the rollback after the machine stops at any point', async () => {
    const broken = { ...BEFORE, [`${PATHS.update}/binary`]: 'broken' }
    const { ends, journals } = await stopAndResume(broken)
    for (const [index, end] of ends.entries()) {
      expect(journals[index].phase).toBe('rolled-back')
      expect(end.get(`${PATHS.app}/binary`)).toBe('old')
      expect(end.get('/state/state.json')).toBe('before')
      expect([...end.keys()].filter((key) => !key.startsWith('/work/'))).toHaveLength(2)
    }
  })

  it('finishes going back after the machine stops at any point, with an app to open throughout', async () => {
    const m = machine(BEFORE)
    const kept = rollBack(await runInstall(start(), m.ops))
    const total = machine(files(m.fs))
    await runInstall(kept, total.ops)
    for (let stopAfter = 0; stopAfter < total.changes(); stopAfter += 1) {
      const first = machine(files(m.fs), { stopAfter })
      await expect(runInstall(kept, first.ops)).rejects.toBeInstanceOf(Stopped)
      expect(first.fs.has(`${PATHS.app}/binary`) || first.fs.has(`${AT.previous}/binary`)).toBe(
        true
      )
      const second = machine(files(first.fs))
      await runInstall(first.saved.at(-1) ?? kept, second.ops)
      expect(files(second.fs)).toEqual(ROLLED_BACK)
    }
  })

  it('opens the app in place when the helper cannot carry on, even if the journal cannot be saved', async () => {
    const m = machine(BEFORE, { failOn: `save ${PATHS.work}` })
    await expect(abandonInstall(start(), 'disk full', m.ops)).rejects.toThrow('save failed')
    expect(m.launched).toEqual([PATHS.app])
  })
})
