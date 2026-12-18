import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import { t, tEnglish } from '../../../src/renderer/src/strings/t'
import { byId } from '../../../src/shared/by-id'
import type { ChatItem } from '../../../src/shared/types'
import { runGit } from '../../fixtures/git'
import { sessionOf, taskOf } from '../../fixtures/session'
import {
  created,
  enqueue,
  env,
  GIT_STEP,
  promptsTo,
  repo,
  root,
  savedSummary,
  state,
  task,
  transcriptSnapshot,
  turn,
  withWorkHarness,
  work,
  worktree
} from './work-harness'

withWorkHarness()

const SOURCE = 'moly/notes'
const source = (): string => join(root, 'worktrees', 'notes')
const said = (kind: 'user' | 'agent', text: string): ChatItem => ({
  kind,
  id: text,
  turnId: 't',
  content: [{ type: 'text', text }]
})

// An author's task whose branch holds one commit, with the session handed over and another one.
beforeEach(async () => {
  await runGit(env, repo, 'worktree', 'add', '-b', SOURCE, source(), 'HEAD')
  await writeFile(join(source(), 'notes.txt'), 'notes\n')
  await runGit(env, source(), 'add', 'notes.txt')
  await runGit(env, source(), 'commit', '-m', 'Add notes')
  await writeFile(join(source(), 'draft.txt'), 'not saved\n')
  state.tasks.push(
    taskOf('notes', { projectId: 'p', title: 'Notes', branch: SOURCE, worktreePath: source() })
  )
  state.sessions.push(
    sessionOf('handed', { taskId: 'notes', name: 'Sign in again' }),
    sessionOf('other', { taskId: 'notes', name: 'Agent file', status: 'running' })
  )
  transcriptSnapshot.mockImplementation((sessionId?: string) =>
    sessionId === 'handed' ? [said('user', 'Add notes'), said('agent', 'Notes are in.')] : []
  )
})

it('carries the session on in a task of its own from its branch tip, its conversation riding along with the brief', async () => {
  byId(state.sessions, 'handed', 'session').options = { model: 'sonnet', effort: 'high' }
  const tip = await runGit(env, source(), 'rev-parse', 'HEAD')
  expect(await work.give('handed', 'session', false)).toBe(tip)
  expect(created).toMatchObject([
    {
      input: { title: 'Sign in again', agent: 'claude', orchestrated: true, startAt: tip },
      options: { model: 'sonnet', effort: 'high' }
    }
  ])
  expect(task()).toMatchObject({
    title: 'Sign in again',
    molyTaskId: 'moly-task',
    step: 'building'
  })
  expect(existsSync(join(worktree(), 'notes.txt'))).toBe(true)
  expect(existsSync(join(worktree(), 'draft.txt'))).toBe(false)
  expect(enqueue).toHaveBeenCalledExactlyOnceWith('builder', {
    origin: 'transfer',
    startsTurn: false,
    text: expect.stringContaining('user: Add notes\n\nagent: Notes are in.')
  })
  expect(promptsTo('builder')).toHaveLength(1)
  expect(promptsTo('handed')).toEqual([])
  expect(state.tasks.find(({ id }) => id === 'notes')?.builderSessionId).toBeUndefined()
})

it('as built goes straight to checks, the conversation waiting for the first fix request', async () => {
  await work.give('handed', 'session', true)
  await vi.waitFor(() => expect(task().step).toBe('ready'), GIT_STEP)
  expect(enqueue).toHaveBeenCalledOnce()
  expect(promptsTo('builder')).toEqual([])
})

it("after the merge only the orchestrator's own branch, folder and session are gone", async () => {
  await work.give('handed', 'session', false)
  work.onTurnEnd(turn())
  await vi.waitFor(() => expect(task().step).toBe('ready'), GIT_STEP)
  await work.accept('p', task().id)
  expect(task().step).toBe('merged')
  expect(await runGit(env, repo, 'log', '-1', '--format=%s', 'HEAD^2')).toBe('Add notes')
  expect(existsSync(worktree())).toBe(false)
  expect(state.tasks.map(({ id }) => id)).toEqual(['notes'])
  expect(state.sessions.filter(({ taskId }) => taskId === 'notes')).toHaveLength(2)
  expect(existsSync(join(source(), 'draft.txt'))).toBe(true)
  expect(await runGit(env, repo, 'branch', '--list', SOURCE)).toContain(SOURCE)
})

it('gives the summary saved at the last turn end, named as one, when Moly holds no transcript', async () => {
  transcriptSnapshot.mockReturnValue([])
  savedSummary.mockResolvedValue('agent: Notes are in.')
  await work.give('handed', 'session', false)
  expect(enqueue).toHaveBeenCalledWith(
    'builder',
    expect.objectContaining({
      text: expect.stringContaining(
        `${tEnglish('orchestrator.agent.handedSession.summary')}\n\nagent: Notes are in.`
      )
    })
  )
})

it('refuses a session the orchestrator already carries on, until that task merged', async () => {
  await work.give('handed', 'session', false)
  await expect(work.give('handed', 'session', false)).rejects.toThrow(
    t('orchestrator.handOver.sessionGiven', { session: 'Sign in again' })
  )
  expect(created).toHaveLength(1)
})

it('refuses a session mid-turn and leaves nothing made', async () => {
  await expect(work.give('other', 'session', false)).rejects.toThrow(
    t('orchestrator.handOver.sessionWorking', { session: 'Agent file' })
  )
  expect(created).toEqual([])
})

it("refuses the orchestrator's own conversation and leaves nothing made", async () => {
  state.tasks.push(taskOf('home', { projectId: 'p', orchestratorHome: true, worktreePath: repo }))
  state.sessions.push(sessionOf('conversation', { taskId: 'home' }))
  await expect(work.give('conversation', 'session', false)).rejects.toThrow(
    t('orchestrator.handOver.home')
  )
  expect(created).toEqual([])
})
