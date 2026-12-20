import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { byId } from '../../../src/shared/by-id'
import type { OrchestratorTask } from '../../../src/shared/orchestrator/state'
import type { TestRun } from '../../../src/main/orchestrator/project-tests'
import { runGit } from '../../fixtures/git'
import { TASK_PLAN } from '../../fixtures/orchestrator'
import {
  commitPackage,
  deps,
  env,
  GIT_STEP,
  goals,
  newWork,
  orchestrators,
  promptsTo,
  repo,
  restart,
  setWork,
  state,
  withHome,
  withWorkHarness,
  work
} from './work-harness'

withWorkHarness()

const PASSED: TestRun = { passed: true, code: 0, output: '' }

const taskOf = (id: string): OrchestratorTask =>
  byId(orchestrators.get('p').tasks, id, 'orchestratorTask')

// The tests a run is given, by where it ran: the batch's stacked copy or a task's own worktree.
let runs: { cwd: string; lowPriority: boolean | undefined; signal: AbortSignal }[]

// Typecheck fails wherever `${bad}.txt` is; held runs wait until released or stopped.
function fakeTests(bad: string | null, held?: Promise<void>): void {
  runs = []
  setWork(
    newWork({
      runTests: async (_command, { cwd, lowPriority, signal }) => {
        runs.push({ cwd, lowPriority, signal })
        if (held)
          await new Promise<void>((resolve, reject) => {
            void held.then(resolve)
            signal.addEventListener('abort', () => reject(signal.reason), { once: true })
          })
        return bad && existsSync(join(cwd, `${bad}.txt`))
          ? { passed: false, code: 1, output: `${bad} breaks the typecheck` }
          : PASSED
      }
    })
  )
}

const batchRuns = (): typeof runs => runs.filter(({ cwd }) => cwd.includes('moly-ready-'))

// Ready tasks that each add a file of their name, merging on their own into main, whose project
// has a typecheck.
async function readyTasks(ids: string[]): Promise<void> {
  withHome()
  await commitPackage(repo, { scripts: { typecheck: 'tsc' } })
  orchestrators.dispatch('p', {
    type: 'settings-changed',
    at: new Date().toISOString(),
    settings: { autopilot: 'full', mergeOnItsOwn: true }
  })
  await work.addGoal('p', { text: 'Add files' })
  orchestrators.dispatch('p', {
    type: 'tasks-planned',
    at: new Date().toISOString(),
    goalId: goals()[0].id,
    tasks: ids.map((id) => ({ id, title: `Add ${id}`, dependsOn: [], ...TASK_PLAN }))
  })
  for (const id of ids) {
    const { task } = await deps().sessions.createTask(
      { projectId: 'p', title: `Add ${id}`, agent: 'claude', orchestrated: true },
      {}
    )
    await writeFile(join(task.worktreePath, `${id}.txt`), `${id}\n`)
    await runGit(env, task.worktreePath, 'add', `${id}.txt`)
    await runGit(env, task.worktreePath, 'commit', '-m', `Add ${id}`)
    for (const event of [
      { type: 'task-started' as const, taskId: id, molyTaskId: task.id },
      { type: 'task-step-reached' as const, taskId: id, step: 'ready' as const }
    ])
      orchestrators.dispatch('p', { ...event, at: new Date().toISOString() })
  }
}

const mainMerges = async (count: number): Promise<string[]> =>
  (await runGit(env, repo, 'log', '--first-parent', '--format=%s', `-${count}`)).split('\n')

it('tests five ready tasks once, together, and lands each on main as its own merge', async () => {
  fakeTests(null)
  const ids = ['a', 'b', 'c', 'd', 'e']
  await readyTasks(ids)
  await work.checkSources(['p'])
  await vi.waitFor(
    () => expect(ids.map((id) => taskOf(id).step)).toEqual(ids.map(() => 'merged')),
    GIT_STEP
  )

  await vi.waitFor(() => expect(orchestrators.get('p').mergeBatch).toBeUndefined(), GIT_STEP)
  expect(batchRuns()).toHaveLength(1)
  expect(runs.every(({ lowPriority }) => lowPriority === true)).toBe(true)
  const merges = ids.map((id) => taskOf(id).merge)
  expect(merges.every((merge) => merge?.by === 'autopilot')).toBe(true)
  for (const [index, merge] of merges.entries())
    if (index > 0) expect(merge?.before).toBe(merges[index - 1]?.commit)
  expect(await runGit(env, repo, 'rev-parse', 'HEAD')).toBe(merges.at(-1)?.commit)
  expect(await mainMerges(5)).toEqual(
    merges.map((merge) => `Merge branch '${merge?.branch}'`).toReversed()
  )
  for (const id of ids) expect(existsSync(join(repo, `${id}.txt`))).toBe(true)
  const worktrees = state.tasks.filter(({ orchestratorHome }) => !orchestratorHome)
  expect(worktrees.filter(({ worktreePath }) => existsSync(worktreePath))).toEqual([])
})

it('splits a batch with one bad task until it is found: the other four land and it goes back to its builder', async () => {
  fakeTests('c')
  const ids = ['a', 'b', 'c', 'd', 'e']
  await readyTasks(ids)
  const builderOfC = byId(state.tasks, taskOf('c').molyTaskId ?? '', 'task').builderSessionId ?? ''
  await work.checkSources(['p'])
  await vi.waitFor(
    () =>
      expect(ids.map((id) => taskOf(id).step)).toEqual([
        'merged',
        'merged',
        'checking',
        'merged',
        'merged'
      ]),
    GIT_STEP
  )

  expect(taskOf('c')).toMatchObject({
    check: { phase: 'fixing', fixingTests: true },
    mergeAttempts: { count: 1, failure: 'tests' }
  })
  expect(promptsTo(builderOfC).at(-1)?.[1]).toContain('c breaks the typecheck')
  // All five, then a, b and c, then a and b, then d and e.
  expect(batchRuns()).toHaveLength(4)
  expect(existsSync(join(repo, 'c.txt'))).toBe(false)
})

it('runs a batch cut short by a restart again, and lands it', async () => {
  let release = (): void => {}
  fakeTests(null, new Promise<void>((resolve) => (release = resolve)))
  await readyTasks(['a', 'b'])
  await work.checkSources(['p'])
  await vi.waitFor(() => expect(batchRuns()).toHaveLength(1), GIT_STEP)

  await restart()
  expect(batchRuns()[0].signal.aborted).toBe(true)
  expect(orchestrators.get('p').mergeBatch?.taskIds).toEqual(['a', 'b'])
  release()
  await work.checkSources(['p'])
  await vi.waitFor(
    () => expect([taskOf('a').step, taskOf('b').step]).toEqual(['merged', 'merged']),
    GIT_STEP
  )
  await vi.waitFor(() => expect(orchestrators.get('p').mergeBatch).toBeUndefined(), GIT_STEP)
})

it('drops the batch and stops its run when one of its tasks is put aside', async () => {
  fakeTests(null, new Promise<void>(() => {}))
  await readyTasks(['a', 'b'])
  await work.checkSources(['p'])
  await vi.waitFor(() => expect(batchRuns()).toHaveLength(1), GIT_STEP)

  await work.putAside('p', 'b')
  expect(batchRuns()[0].signal.aborted).toBe(true)
  await vi.waitFor(() => expect(taskOf('a').step).toBe('merged'), GIT_STEP)
  expect(taskOf('b')).toMatchObject({ step: 'ready', status: 'put-aside' })
  expect(orchestrators.get('p').mergeBatch).toBeUndefined()
  expect(await runGit(env, repo, 'worktree', 'list')).not.toContain('moly-ready-')
})

it('gives up a batch whose one-task half cannot merge, so the tasks behind it still merge', async () => {
  fakeTests('a')
  await readyTasks(['a', 'b'])
  await writeFile(join(repo, 'a.txt'), 'mine\n')
  await work.checkSources(['p'])
  await vi.waitFor(() => expect(taskOf('b').step).toBe('merged'), GIT_STEP)

  expect(taskOf('a')).toMatchObject({ step: 'ready', status: 'idle' })
  expect(orchestrators.get('p').mergeBatch).toBeUndefined()
})
