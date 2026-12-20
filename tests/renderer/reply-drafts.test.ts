// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import {
  hideNeedsYou,
  loadBoardAnswers,
  pruneReplyDrafts,
  sendBoardReply,
  setReplyDraft
} from '../../src/renderer/src/board-answers'
import type { NeedsYou } from '../../src/renderer/src/needs-you'
import {
  orchestratorQuestionDraftKey,
  readDrafts,
  readKeys,
  withDraft
} from '../../src/renderer/src/reply-drafts'
import { loadOrchestrators, useMoly } from '../../src/renderer/src/store'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import { newOrchestrator, type OrchestratorState } from '../../src/shared/orchestrator/state'
import type { PermissionRequest, QuickReplyState, Session } from '../../src/shared/types'
import { mockMoly } from '../fixtures/dom'
import { TASK_PLAN } from '../fixtures/orchestrator'
import { sessionOf } from '../fixtures/session'

const initial = useMoly.getState()
const at = '2026-11-19T08:00:00Z'

afterEach(() => vi.restoreAllMocks())

function asking(): OrchestratorState {
  return reduceOrchestrator(
    reduceOrchestrator(
      reduceOrchestrator(newOrchestrator('p', []), {
        type: 'goal-added',
        at,
        goal: { id: 'g', text: 'Export', source: { kind: 'words' }, urgent: false }
      }),
      {
        type: 'tasks-planned',
        at,
        goalId: 'g',
        tasks: [{ id: 'task', title: 'Export', dependsOn: [], ...TASK_PLAN }]
      }
    ),
    {
      type: 'question-asked',
      at,
      question: { id: 'q', taskId: 'task', text: 'Which color?', options: [], suggested: null }
    }
  )
}

beforeEach(() => {
  localStorage.clear()
  const state = defaultState()
  state.sessions = [sessionOf('s1'), sessionOf('s2')]
  useMoly.setState({ ...initial, state }, true)
})

function restart(): void {
  useMoly.setState({ replyDrafts: {}, hiddenResults: [] })
  loadBoardAnswers()
}

it('a draft is set, replaced and cleared', () => {
  let drafts = withDraft({}, 's1/question/a', 'Blue')
  drafts = withDraft(drafts, 's1/question/a', 'Blue, please')
  drafts = withDraft(drafts, 's2/permission/r', 'Not on main')
  expect(drafts).toEqual({ 's1/question/a': 'Blue, please', 's2/permission/r': 'Not on main' })
  expect(withDraft(drafts, 's1/question/a', '')).toEqual({ 's2/permission/r': 'Not on main' })
})

function changeSession(change: (session: Session) => void): void {
  const state = structuredClone(useMoly.getState().state)
  if (!state) throw new Error('Missing state')
  change(state.sessions[0])
  useMoly.setState({ state })
}

const waiting = { count: 1, reason: 'Waiting for your colour choice.', signalled: false }

it('a draft leaves with its card, answered in the chat or removed with its session', () => {
  changeSession((session) => (session.operatorWait = waiting))
  useMoly.setState({ requests: [{ ...request, requestId: 'r' }] })
  setReplyDraft('s1/question/wait', 'Blue')
  setReplyDraft('s1/permission/r', 'Not on main')
  setReplyDraft('gone/question/wait', 'Green')
  const stop = pruneReplyDrafts()
  expect(useMoly.getState().replyDrafts).toEqual({
    's1/question/wait': 'Blue',
    's1/permission/r': 'Not on main'
  })
  useMoly.setState({ requests: [] })
  expect(Object.keys(readDrafts(localStorage.getItem('moly.board.replyDrafts')))).toEqual([
    's1/question/wait'
  ])
  changeSession((session) => delete session.operatorWait)
  expect(useMoly.getState().replyDrafts).toEqual({})
  stop()
})

it('a draft stays while its session still asks, whatever its status does, and leaves with the question', () => {
  changeSession((session) => {
    session.status = 'running'
    session.operatorWait = waiting
  })
  setReplyDraft('s1/question/wait', 'Blue')
  const stop = pruneReplyDrafts()
  changeSession((session) => {
    session.status = 'idle'
    session.lastActiveAt = '2030-01-01T00:00:00Z'
  })
  expect(useMoly.getState().replyDrafts).toEqual({ 's1/question/wait': 'Blue' })

  const asked: QuickReplyState = {
    kind: 'native',
    id: 'q1',
    question: 'Which colour?',
    replies: [],
    loading: false,
    multiple: false,
    secret: false
  }
  useMoly.setState({ quickReplies: { s1: asked } })
  expect(useMoly.getState().replyDrafts).toEqual({ 's1/question/wait': 'Blue' })

  changeSession((session) => delete session.operatorWait)
  expect(useMoly.getState().replyDrafts).toEqual({})
  setReplyDraft('s1/question/reply/q1', 'Blue')
  useMoly.setState({ quickReplies: { s1: { ...asked, id: 'q2' } } })
  expect(useMoly.getState().replyDrafts).toEqual({})
  stop()
})

it('reads stored drafts and keys leniently', () => {
  expect(readDrafts(null)).toEqual({})
  expect(readDrafts('{oops')).toEqual({})
  expect(readDrafts('["a"]')).toEqual({})
  expect(readDrafts('{"a":"text","b":3}')).toEqual({ a: 'text' })
  expect(readKeys('["a",1,"b"]')).toEqual(['a', 'b'])
  expect(readKeys('{}')).toEqual([])
})

it('keeps an open orchestrator question draft through repeated updates alongside session drafts', () => {
  const orchestrator = asking()
  const key = orchestratorQuestionDraftKey('q')
  const sessionKey = 's1/question/wait'
  changeSession((session) => (session.operatorWait = waiting))
  useMoly.setState({ orchestrators: { p: orchestrator }, orchestratorsLoaded: true })
  setReplyDraft(key, 'Use blue, please')
  setReplyDraft(sessionKey, 'Session answer')
  const stop = pruneReplyDrafts()
  try {
    for (let index = 0; index < 4; index++) {
      useMoly.setState({ orchestrators: { p: structuredClone(orchestrator) } })
      useMoly.setState({ state: structuredClone(useMoly.getState().state), requests: [] })
      expect(useMoly.getState().replyDrafts).toEqual({
        [key]: 'Use blue, please',
        [sessionKey]: 'Session answer'
      })
    }
    useMoly.setState({
      orchestrators: {
        p: reduceOrchestrator(orchestrator, {
          type: 'question-answered',
          at,
          questionId: 'q',
          answer: 'Green',
          by: 'author'
        })
      }
    })
    expect(useMoly.getState().replyDrafts).toEqual({ [sessionKey]: 'Session answer' })
    expect(readDrafts(localStorage.getItem('moly.board.replyDrafts'))).toEqual({
      [sessionKey]: 'Session answer'
    })
  } finally {
    stop()
  }
})

it.each(['question', 'task', 'orchestrator'])(
  'drops an orchestrator draft when its %s is removed',
  (removed) => {
    const orchestrator = asking()
    useMoly.setState({ orchestrators: { p: orchestrator }, orchestratorsLoaded: true })
    setReplyDraft(orchestratorQuestionDraftKey('q'), 'Use blue')
    const stop = pruneReplyDrafts()
    try {
      useMoly.setState({
        orchestrators:
          removed === 'orchestrator'
            ? {}
            : {
                p: {
                  ...orchestrator,
                  questions: removed === 'question' ? [] : orchestrator.questions,
                  tasks: removed === 'task' ? [] : orchestrator.tasks
                }
              }
      })
      expect(useMoly.getState().replyDrafts).toEqual({})
      expect(readDrafts(localStorage.getItem('moly.board.replyDrafts'))).toEqual({})
    } finally {
      stop()
    }
  }
)

it.each([true, false])(
  'keeps stored question drafts until orchestrators load, then retains only open ones (open: %s)',
  async (open) => {
    const key = orchestratorQuestionDraftKey('q')
    setReplyDraft(key, 'Use blue')
    restart()
    const loaded = Promise.withResolvers<OrchestratorState[]>()
    mockMoly({ listOrchestrators: vi.fn(() => loaded.promise) })
    const loading = loadOrchestrators()
    const stop = pruneReplyDrafts()
    try {
      expect(useMoly.getState().replyDrafts).toEqual({ [key]: 'Use blue' })
      useMoly.setState({ state: structuredClone(useMoly.getState().state), requests: [] })
      expect(readDrafts(localStorage.getItem('moly.board.replyDrafts'))).toEqual({
        [key]: 'Use blue'
      })
      loaded.resolve(open ? [asking()] : [])
      await loading
      expect(useMoly.getState().replyDrafts).toEqual(open ? { [key]: 'Use blue' } : {})
      expect(readDrafts(localStorage.getItem('moly.board.replyDrafts'))).toEqual(
        open ? { [key]: 'Use blue' } : {}
      )
    } finally {
      stop()
    }
  }
)

it('a draft survives a restart and is cleared once sent', async () => {
  const sendPrompt = vi.fn(async () => ({}))
  mockMoly({ sendPrompt })
  setReplyDraft('s1/question/a', 'Use blue')
  restart()
  expect(useMoly.getState().replyDrafts).toEqual({ 's1/question/a': 'Use blue' })
  await sendBoardReply('s1/question/a', 's1', 'Use blue', null)
  expect(sendPrompt).toHaveBeenCalledWith('s1', 'Use blue')
  restart()
  expect(useMoly.getState().replyDrafts).toEqual({})
})

it('a failed send keeps the draft and says why', async () => {
  mockMoly({ sendPrompt: vi.fn(async () => Promise.reject(new Error('Session is gone'))) })
  setReplyDraft('s1/question/a', 'Use blue')
  await sendBoardReply('s1/question/a', 's1', 'Use blue', null)
  expect(useMoly.getState().replyDrafts).toEqual({ 's1/question/a': 'Use blue' })
  expect(useMoly.getState().replyErrors).toEqual({ 's1/question/a': 'Session is gone' })
  setReplyDraft('s1/question/a', 'Use blue now')
  expect(useMoly.getState().replyErrors).toEqual({})
})

const request: PermissionRequest = {
  type: 'permission-request',
  askedAt: '2026-11-16T10:00:00Z',
  toolKind: 'execute',
  requestId: 'r',
  sessionId: 's1',
  acpSessionId: 'acp',
  title: 'git push',
  options: [
    { optionId: 'yes', name: 'Allow', kind: 'allow_once' },
    { optionId: 'no', name: 'Reject', kind: 'reject_once' }
  ]
}

it('a denial sends its reason with the denial', async () => {
  const denyWithReason = vi.fn(async () => ({}))
  mockMoly({ denyWithReason })
  setReplyDraft('s1/permission/r', 'Not on main')
  await sendBoardReply('s1/permission/r', 's1', 'Not on main', request)
  expect(denyWithReason).toHaveBeenCalledWith('s1', 'r', 'Not on main')
  expect(useMoly.getState().replyDrafts).toEqual({})
  expect(useMoly.getState().actionErrors).toEqual({})
})

it('a denial that fails with its card still open keeps the reason on the card', async () => {
  useMoly.setState({ requests: [request] })
  mockMoly({ denyWithReason: vi.fn(async () => Promise.reject(new Error('No answer'))) })
  setReplyDraft('s1/permission/r', 'Not on main')
  await sendBoardReply('s1/permission/r', 's1', 'Not on main', request)
  expect(useMoly.getState().replyDrafts).toEqual({ 's1/permission/r': 'Not on main' })
  expect(useMoly.getState().replyErrors).toEqual({ 's1/permission/r': 'No answer' })
  expect(useMoly.getState().drafts).toEqual({})
})

it('a reason that could not be steered is not put back anywhere; a failed denial after the card closed moves it to the chat', async () => {
  mockMoly({ denyWithReason: vi.fn(async () => ({ steerError: 'Could not steer' })) })
  setReplyDraft('s1/permission/r', 'Not on main')
  await sendBoardReply('s1/permission/r', 's1', 'Not on main', request)
  expect(useMoly.getState().replyDrafts).toEqual({})
  expect(useMoly.getState().drafts).toEqual({})
  expect(useMoly.getState().actionErrors).toEqual({ s1: 'Could not steer' })

  mockMoly({ denyWithReason: vi.fn(async () => Promise.reject(new Error('Not sent'))) })
  setReplyDraft('s1/permission/r', 'Not on main')
  await sendBoardReply('s1/permission/r', 's1', 'Not on main', request)
  expect(useMoly.getState().replyDrafts).toEqual({})
  expect(useMoly.getState().drafts).toEqual({ s1: 'Not on main' })
  expect(useMoly.getState().actionErrors).toEqual({ s1: 'Not sent' })
})

it('Hide keeps a result off Needs you across a restart', () => {
  const row: NeedsYou = {
    kind: 'finished',
    space: { id: 'space', name: 'Space', color: 0, icon: 'rocket' },
    sessionId: 's1',
    requestId: null,
    questionRef: null,
    title: 'Done',
    since: sessionOf('s1').lastActiveAt
  }
  hideNeedsYou(row)
  restart()
  expect(useMoly.getState().hiddenResults).toEqual([`s1@${row.since}`])
})
