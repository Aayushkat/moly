import { describe, expect, it } from 'vitest'
import { sentOf } from '../fixtures/pull-request'
import { READY_BRANCH } from '../../src/shared/orchestrator/landing'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  checkSplit,
  proposeSplit,
  readyToSend,
  type Carries,
  type SendGroup
} from '../../src/shared/orchestrator/sending'
import {
  newOrchestrator,
  type OrchestratorState,
  type OrchestratorTask,
  type SentGroup
} from '../../src/shared/orchestrator/state'
import { t } from '../../src/renderer/src/strings/t'
import { TASK_PLAN } from '../fixtures/orchestrator'

const at = '2026-11-18T09:00:00.000Z'
const none: Carries = new Map()

function task(
  id: string,
  goalId: string,
  { dependsOn = [], target = READY_BRANCH }: { dependsOn?: string[]; target?: string | null } = {}
): OrchestratorTask {
  return {
    ...TASK_PLAN,
    id,
    goalId,
    title: `Task ${id}`,
    dependsOn,
    molyTaskId: null,
    step: target === null ? 'ready' : 'merged',
    status: 'idle',
    waitsUntil: null,
    ...(target === null
      ? {}
      : {
          merge: {
            branch: `b-${id}`,
            target,
            before: 'b0',
            commit: `m-${id}`,
            tip: `tip-${id}`,
            by: 'author' as const
          }
        })
  }
}

function board(tasks: OrchestratorTask[], sent: SentGroup[] = []): OrchestratorState {
  const goals = [...new Set(tasks.map(({ goalId }) => goalId))].map((id) => ({
    id,
    text: id === 'chat' ? 'Chat UI\nwith more words' : id,
    source: { kind: 'words' as const },
    urgent: false,
    addedAt: at,
    plan: { state: 'planned' as const }
  }))
  return { ...newOrchestrator('p1', []), goals, tasks, sent }
}

const sentGroup = (taskIds: string[]): SentGroup => sentOf({ taskIds })

const ids = (groups: SendGroup[]): { title: string; taskIds: string[] }[] =>
  groups.map(({ title, tasks }) => ({ title, taskIds: tasks.map(({ id }) => id) }))
const split = (
  state: OrchestratorState,
  carries: Carries,
  groups: string[][]
): { groups: { title: string; taskIds: string[] }[] } | { refusal: string } => {
  const checked = checkSplit(state, carries, groups)
  return 'refusal' in checked ? checked : { groups: ids(checked.groups) }
}

describe('ready to send', () => {
  it('holds only tasks accepted into the ready-to-send branch and not sent yet', () => {
    const state = board(
      [
        task('a', 'chat'),
        task('b', 'chat', { target: 'main' }),
        task('c', 'chat', { target: null }),
        task('d', 'chat')
      ],
      [sentGroup(['d'])]
    )
    expect(readyToSend(state).map(({ id }) => id)).toEqual(['a'])
  })
})

describe('proposing a split', () => {
  it('opens one pull request per goal, titled by its goal', () => {
    const state = board([task('a', 'chat'), task('l', 'limits'), task('b', 'chat')])
    expect(ids(proposeSplit(state, none))).toEqual([
      { title: 'Chat UI', taskIds: ['a', 'b'] },
      { title: 'limits', taskIds: ['l'] }
    ])
  })

  it('puts a task with a ready task of another goal it needs, after it', () => {
    const state = board([task('a', 'chat', { dependsOn: ['l'] }), task('l', 'limits')])
    expect(ids(proposeSplit(state, none))).toEqual([
      { title: 'Chat UI; limits', taskIds: ['l', 'a'] }
    ])
  })

  it('keeps a task with the ready task whose work its branch holds', () => {
    const state = board([task('a', 'chat'), task('l', 'limits')])
    expect(ids(proposeSplit(state, new Map([['l', ['a']]])))).toEqual([
      { title: 'Chat UI; limits', taskIds: ['a', 'l'] }
    ])
  })

  it('ignores a dependency already on GitHub', () => {
    const state = board(
      [task('a', 'chat', { dependsOn: ['l'] }), task('l', 'limits')],
      [sentGroup(['l'])]
    )
    expect(ids(proposeSplit(state, none))).toEqual([{ title: 'Chat UI', taskIds: ['a'] }])
  })
})

describe("checking the author's split", () => {
  const state = board([
    task('a', 'chat'),
    task('b', 'chat', { dependsOn: ['a'] }),
    task('l', 'limits')
  ])

  it('opens it as said, each task after those it needs', () => {
    expect(split(state, none, [['l'], ['b', 'a']])).toEqual({
      groups: [
        { title: 'limits', taskIds: ['l'] },
        { title: 'Chat UI', taskIds: ['a', 'b'] }
      ]
    })
  })

  it('takes "one" as every task in a single pull request', () => {
    expect(split(state, none, [['l', 'b', 'a']])).toEqual({
      groups: [{ title: 'Chat UI; limits', taskIds: ['a', 'b', 'l'] }]
    })
  })

  it('may leave out a task nothing in it needs', () => {
    expect(split(state, none, [['l']])).toEqual({
      groups: [{ title: 'limits', taskIds: ['l'] }]
    })
  })

  it('refuses to part a task from a ready task it needs', () => {
    const together = t('orchestrator.send.refused.together', {
      title: 'Task b',
      needs: 'Task a'
    })
    expect(split(state, none, [['a'], ['b']])).toEqual({ refusal: together })
    expect(split(state, none, [['b']])).toEqual({ refusal: together })
  })

  it('refuses a task in two pull requests', () => {
    expect(split(state, none, [['l'], ['l']])).toEqual({
      refusal: t('orchestrator.send.refused.twice', { title: 'Task l' })
    })
  })

  it('refuses a task that is not waiting to be sent', () => {
    const withBuilding = board([...state.tasks, task('x', 'chat', { target: null })])
    expect(split(withBuilding, none, [['x']])).toEqual({
      refusal: t('orchestrator.send.refused.notReady', { id: 'x' })
    })
  })
})

describe('a sent group', () => {
  it('takes its tasks out of ready to send', () => {
    const state = board([task('a', 'chat'), task('l', 'limits')])
    const after = reduceOrchestrator(state, { type: 'group-sent', group: sentGroup(['a']), at })
    expect(readyToSend(after).map(({ id }) => id)).toEqual(['l'])
  })

  it('is refused for a task that is not waiting to be sent', () => {
    const state = board([task('a', 'chat')], [sentGroup(['a'])])
    expect(() =>
      reduceOrchestrator(state, { type: 'group-sent', group: sentGroup(['a']), at })
    ).toThrow(t('orchestrator.send.refused.notReady', { id: 'a' }))
  })
})
