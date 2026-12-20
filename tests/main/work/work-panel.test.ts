import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StateStore } from '../../../src/main/store'
import { ChecksFiles } from '../../../src/main/work/checks-files'
import { flowSession } from '../../../src/main/work/flow-session'
import { SkillStats } from '../../../src/main/work/skill-stats'
import { countDone } from '../../../src/main/work/stats'
import { WorkPanel } from '../../../src/main/work/work-panel'
import {
  emptyChecks,
  markBuilt,
  reportCheck,
  reportFixes,
  startWork
} from '../../../src/main/work/work-items'
import type { PresetResult } from '../../../src/shared/types'
import { sessionOf, taskOf } from '../../fixtures/session'

const FLOW = { name: 'Build flow', skills: ['review'] }
const BUILDING = { title: 'Add a dark theme' }
const enqueue = vi.fn(async () => ({ queued: true }))
const PLACED = { changed: 1, skipped: 0, kept: 0, failed: [] }
const placeInSpace = vi.fn<(spaceId: string, names: string[]) => Promise<PresetResult>>()
let root: string
let store: StateStore
let checks: ChecksFiles
let stats: SkillStats
let panel: WorkPanel

// One work item whose review found an important remark and a minor one, both declined.
async function declinedWork(): Promise<void> {
  const started = startWork(undefined, 'flow', FLOW, { title: 'Add a dark theme' })
  const built = markBuilt(started.item, emptyChecks())
  const reported = reportCheck(
    built,
    emptyChecks(),
    {
      step: 'review',
      fresh: true,
      findings: [
        { where: 'a.ts', finding: 'A deleted space reopens', severity: 'blocker', scope: 'item' },
        { where: 'b.ts', finding: 'Rename the helper', severity: 'minor', scope: 'item' }
      ]
    },
    []
  )
  const fixed = reportFixes(reported.item, reported.checks, [
    { finding: 'F1', outcome: 'rejected', reason: 'Spaces are never deleted yet' },
    { finding: 'F2', outcome: 'rejected', reason: 'Not worth it' }
  ])
  await checks.update(
    'flow',
    () => ({ file: { items: { W1: { ...fixed.checks, counted: stats.today() } } }, result: 0 }),
    () => {}
  )
  await stats.update((total) => countDone(total, stats.today(), fixed.item, fixed.checks))
  store.update((state) => {
    state.sessions[0].work = { ...started.work, items: [fixed.item] }
  })
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'moly-work-panel-'))
  store = new StateStore(join(root, 'state.json'))
  store.update((state) => {
    state.projects = [
      {
        id: 'project',
        spaceId: 'space',
        name: 'App',
        slug: 'app',
        repoPath: '/app',
        secrets: [],
        overrides: {}
      }
    ]
    state.tasks = [taskOf('task')]
    state.sessions = [sessionOf('flow', { taskId: 'task', skillFlow: FLOW })]
  })
  checks = new ChecksFiles(store.checksDirectory)
  stats = new SkillStats(store.checksDirectory)
  panel = new WorkPanel({ store, checks, stats, sessions: { enqueue }, placeInSpace })
  enqueue.mockClear()
  placeInSpace.mockReset().mockResolvedValue(PLACED)
})
afterEach(async () => {
  await store.flush().catch(() => undefined)
  await rm(root, { recursive: true, force: true })
})

describe('reading the checks', () => {
  it('returns each item’s remarks, and nothing for a session without work', async () => {
    expect(await panel.read('flow')).toEqual({})
    await declinedWork()
    const read = await panel.read('flow')
    expect(
      read.W1[0].remarks.map(({ id, outcome, important }) => [id, outcome, important])
    ).toEqual([
      ['F1', 'declined', true],
      ['F2', 'declined', false]
    ])
  })
})

describe('Fix it anyway', () => {
  it('queues the remark to the agent and stops showing it', async () => {
    await declinedWork()
    await panel.fixAnyway('flow', 'W1', 'F1')
    expect(enqueue).toHaveBeenCalledWith('flow', {
      origin: 'message',
      startsTurn: true,
      text: 'Fix remark F1 of work item W1 (Add a dark theme) after all. The remark: A deleted space reopens\nThen report your new decision for it with report_fixes.'
    })
    expect(store.get().sessions[0].work?.items[0]).not.toHaveProperty('importantDeclined')
    expect((await panel.read('flow')).W1[0].remarks[0].dismissed).toBe(true)
  })

  it('moves one count from declined to fixed on the day the item was counted, once', async () => {
    await declinedWork()
    await panel.fixAnyway('flow', 'W1', 'F1')
    await panel.fixAnyway('flow', 'W1', 'F1')
    expect(await stats.totals()).toMatchObject([
      { skill: 'review', items: 1, remarks: 2, fixed: 1, declined: 1 }
    ])
  })

  it('moves no second count when the agent declines the same remark again', async () => {
    await declinedWork()
    await panel.fixAnyway('flow', 'W1', 'F1')
    await checks.update(
      'flow',
      (file) => {
        const current = file.items.W1
        const { outcome, reason } = current.decisions.F1
        const again = { outcome, reason }
        return {
          file: { items: { W1: { ...current, decisions: { ...current.decisions, F1: again } } } },
          result: 0
        }
      },
      () => {}
    )
    await panel.fixAnyway('flow', 'W1', 'F1')
    expect(await stats.totals()).toMatchObject([{ fixed: 1, declined: 1 }])
  })

  it('still asks the agent when the totals cannot be updated', async () => {
    await declinedWork()
    await writeFile(join(store.checksDirectory, 'stats.json'), 'not json')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await panel.fixAnyway('flow', 'W1', 'F1')
    expect(enqueue).toHaveBeenCalledOnce()
  })

  it('does not count an item that was done before it was counted', async () => {
    await declinedWork()
    await checks.update(
      'flow',
      (file) => {
        const { reports, decisions, nextFinding } = file.items.W1
        const older = { reports, decisions, nextFinding }
        return { file: { items: { W1: older } }, result: 0 }
      },
      () => {}
    )
    await stats.update(() => ({ days: {} }))
    await panel.dismiss('flow', 'W1')
    expect(await stats.totals()).toEqual([])
  })

  it('refuses a remark that was not declined, and queues nothing', async () => {
    await declinedWork()
    await expect(panel.fixAnyway('flow', 'W1', 'F9')).rejects.toThrow('F9 was not declined')
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('refuses a session that is no longer live', async () => {
    await declinedWork()
    store.update((state) => {
      state.sessions[0].supersededBy = 'next'
    })
    await expect(panel.fixAnyway('flow', 'W1', 'F1')).rejects.toThrow(
      'This session is no longer active.'
    )
  })
})

describe('Dismiss', () => {
  it('clears what needed a look and keeps the decisions', async () => {
    await declinedWork()
    await panel.dismiss('flow', 'W1')
    const item = store.get().sessions[0].work?.items[0]
    expect(item).not.toHaveProperty('importantDeclined')
    expect(item?.counts.rejected).toBe(2)
  })

  it('silences a stuck item', async () => {
    await declinedWork()
    store.update((state) => {
      const work = state.sessions[0].work
      if (work) work.items[0].state = 'stuck'
    })
    await panel.dismiss('flow', 'W1')
    expect(store.get().sessions[0].work?.items[0].dismissed).toBe(true)
  })
})

describe('Check these changes', () => {
  it('queues a prompt naming the files and leaves the list for the next work item', async () => {
    store.update((state) => {
      state.sessions[0].work = { chain: 'flow', items: [], unchecked: ['src/a.ts', 'src/b.ts'] }
    })
    await panel.checkUnchecked('flow')
    expect(enqueue).toHaveBeenCalledWith('flow', {
      origin: 'message',
      startsTurn: true,
      text: 'These files changed outside any work item: src/a.ts, src/b.ts. Open a work item for them with start_work, then call work_built and run its checks.'
    })
    expect(store.get().sessions[0].work?.unchecked).toHaveLength(2)
  })

  it('names the first twenty files and counts the rest', async () => {
    const files = Array.from({ length: 23 }, (_, index) => `f${index}.ts`)
    store.update((state) => {
      state.sessions[0].work = { chain: 'flow', items: [], unchecked: files }
    })
    await panel.checkUnchecked('flow')
    const [, input] = enqueue.mock.calls[0] as unknown as [string, { text: string }]
    expect(input.text).toContain('f19.ts and 3 more.')
    expect(input.text).not.toContain('f20.ts')
  })

  it('refuses when there is nothing unchecked', async () => {
    await expect(panel.checkUnchecked('flow')).rejects.toThrow('no unchecked changes')
    expect(enqueue).not.toHaveBeenCalled()
  })
})

describe('changing the skill flow', () => {
  it('applies it to the session, steps an item being built, and queues one line', async () => {
    store.update((state) => {
      state.sessions[0].work = startWork(undefined, 'flow', FLOW, BUILDING).work
    })
    await panel.editFlow('flow', ['review', 'security-review'])
    const session = store.get().sessions[0]
    expect(session.skillFlow).toEqual({
      name: 'Build flow',
      skills: ['review', 'security-review']
    })
    expect(session.work?.items[0].steps.map(({ skill }) => skill)).toEqual([
      'review',
      'security-review'
    ])
    expect(enqueue).toHaveBeenCalledTimes(1)
    expect(enqueue).toHaveBeenCalledWith('flow', {
      origin: 'message',
      startsTurn: false,
      text: 'The skill flow for this session changed: security-review added after review. Steps now: review, security-review, fixes. Work items whose checks have started keep their steps.'
    })
  })

  it('queues nothing when the skills are the same', async () => {
    await panel.editFlow('flow', ['review'])
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('places only the added skills in the session’s space before saving the flow', async () => {
    placeInSpace.mockImplementation(async () => {
      expect(store.get().sessions[0].skillFlow?.skills).toEqual(['review'])
      return { ...PLACED, kept: 1 }
    })
    const result = await panel.editFlow('flow', ['security-review', 'review'])
    expect(placeInSpace).toHaveBeenCalledExactlyOnceWith('space', ['security-review'])
    expect(result).toEqual({ ...PLACED, kept: 1 })
    expect(store.get().sessions[0].skillFlow?.skills).toEqual(['security-review', 'review'])
  })

  it('applies the edit to the work as it is once placement is done', async () => {
    placeInSpace.mockImplementation(async () => {
      store.update((state) => {
        state.sessions[0].work = startWork(undefined, 'flow', FLOW, BUILDING).work
      })
      return PLACED
    })
    await panel.editFlow('flow', ['review', 'security-review'])
    expect(store.get().sessions[0].work?.items[0].steps.map(({ skill }) => skill)).toEqual([
      'review',
      'security-review'
    ])
  })

  it('keeps a flow turned off while its added skills were being placed', async () => {
    placeInSpace.mockImplementation(async () => {
      await panel.turnOff('flow')
      return PLACED
    })
    await expect(panel.editFlow('flow', ['review', 'qa'])).rejects.toThrow('no longer active')
    expect(store.get().sessions[0]).not.toHaveProperty('skillFlow')
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('refuses a session whose project has no space', async () => {
    store.update((state) => {
      state.projects = []
    })
    await expect(panel.editFlow('flow', ['review', 'qa'])).rejects.toThrow('no space')
    expect(store.get().sessions[0].skillFlow).toEqual(FLOW)
  })

  it('places nothing when skills are only removed or reordered', async () => {
    store.update((state) => {
      state.sessions[0].skillFlow = { name: 'Build flow', skills: ['review', 'qa'] }
    })
    expect(await panel.editFlow('flow', ['qa', 'review'])).toBeNull()
    expect(await panel.editFlow('flow', ['qa'])).toBeNull()
    expect(placeInSpace).not.toHaveBeenCalled()
  })

  it('leaves the flow and work untouched and names the reason when a skill cannot be placed', async () => {
    store.update((state) => {
      state.sessions[0].work = startWork(undefined, 'flow', FLOW, BUILDING).work
    })
    const before = store.get().sessions[0]
    placeInSpace.mockResolvedValue({
      ...PLACED,
      changed: 0,
      failed: [{ path: '/space/skills/security-review', message: 'not in the library' }]
    })
    await expect(panel.editFlow('flow', ['review', 'security-review'])).rejects.toThrow(
      '/space/skills/security-review: not in the library'
    )
    expect(store.get().sessions[0].skillFlow).toEqual(before.skillFlow)
    expect(store.get().sessions[0].work).toEqual(before.work)
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('refuses a session that has no skill flow', async () => {
    store.update((state) => {
      delete state.sessions[0].skillFlow
    })
    await expect(panel.editFlow('flow', ['review'])).rejects.toThrow('no longer active')
  })
})

describe('turning the skill flow off', () => {
  it('drops the flow so the tools and nudges stop, and keeps the work items', async () => {
    store.update((state) => {
      state.sessions[0].work = startWork(undefined, 'flow', FLOW, BUILDING).work
    })
    expect(flowSession(store.get(), 'flow')).not.toBeNull()
    await panel.turnOff('flow')
    const session = store.get().sessions[0]
    expect(session).not.toHaveProperty('skillFlow')
    expect(session.work?.items).toHaveLength(1)
    expect(flowSession(store.get(), 'flow')).toBeNull()
    expect(enqueue).not.toHaveBeenCalled()
  })
})

it('never mentions accounts, switches or limits to the agent', async () => {
  await declinedWork()
  store.update((state) => {
    const work = state.sessions[0].work
    if (work) work.unchecked = ['a.ts']
  })
  await panel.fixAnyway('flow', 'W1', 'F1')
  await panel.checkUnchecked('flow')
  await panel.editFlow('flow', ['review', 'security-review'])
  for (const [, input] of enqueue.mock.calls as unknown as [string, { text: string }][])
    expect(input.text).not.toMatch(/account|switch|limit/i)
})
