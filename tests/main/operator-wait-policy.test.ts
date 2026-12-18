import { describe, expect, it } from 'vitest'
import {
  operatorWait,
  waitStep,
  waitStopped,
  STOP_AFTER
} from '../../src/main/agents/operator-wait-policy'
import type { OperatorWaitState } from '../../src/shared/types'

describe('operator wait policy', () => {
  it.each(['question', 'blocked'] as const)('recognises %s and signals once', (type) => {
    const first = operatorWait(undefined, undefined, { type, text: 'Choose a colour\nMore detail' })
    expect(first.action).toBe('signal')
    expect(first.state).toMatchObject({ count: 1, reason: 'Choose a colour' })
    const second = operatorWait(first.state, first.previousReply, { type, text: 'Choose a colour' })
    expect(second.action).toBe('none')
    const third = operatorWait(second.state, second.previousReply, {
      type,
      text: 'Choose a colour'
    })
    expect(third.action).toBe('stop')
    expect(
      operatorWait(third.state, third.previousReply, { type, text: 'Choose a colour' }).action
    ).toBe('none')
  })

  it('recognises repeated replies despite case, digits, punctuation and whitespace, capped at three', () => {
    const first = operatorWait(undefined, undefined, {
      type: 'reply',
      text: 'Waiting for your answer. Attempt 1.'
    })
    expect(first.action).toBe('none')
    const second = operatorWait(first.state, first.previousReply, {
      type: 'reply',
      text: 'WAITING for your answer!  Attempt 2'
    })
    expect(second.action).toBe('signal')
    const third = operatorWait(second.state, second.previousReply, {
      type: 'reply',
      text: 'Waiting for your answer, attempt 3.'
    })
    expect(third.action).toBe('stop')
    expect(third.state?.count).toBe(3)
  })

  it.each([
    { type: 'work' as const },
    { type: 'reply' as const, text: 'Implemented the parser and verified the output.' }
  ])('resets consecutive waits after real work: $type', (event) => {
    const first = operatorWait(undefined, undefined, { type: 'question', text: 'Choose a colour' })
    const result = operatorWait(first.state, first.previousReply, event)
    expect(result.state).toMatchObject({ count: 0, reason: 'Choose a colour', signalled: true })
    expect(
      operatorWait(result.state, result.previousReply, { type: 'blocked', text: 'Choose a colour' })
        .action
    ).toBe('none')
  })

  it('uses the similarity threshold for small wording changes and ignores empty replies', () => {
    const first = operatorWait(undefined, undefined, {
      type: 'reply',
      text: 'Please choose the deployment region so I can finish this task today'
    })
    expect(
      operatorWait(first.state, first.previousReply, { type: 'reply', text: '  ' }).state
    ).toEqual(first.state)
    const second = operatorWait(first.state, first.previousReply, {
      type: 'reply',
      text: 'Please choose the deployment region so I can finish this task'
    })
    expect(second.action).toBe('signal')
  })

  it('keeps the cut-off until an operator answers, even if more work arrives', () => {
    const state: OperatorWaitState = {
      count: STOP_AFTER,
      reason: 'Choose a region',
      signalled: true
    }
    expect(operatorWait(state, undefined, { type: 'work' })).toEqual({
      state,
      previousReply: undefined,
      action: 'none'
    })
  })

  it('recognises the stop cap', () => {
    expect(waitStopped(undefined)).toBe(false)
    expect(waitStopped({ count: STOP_AFTER, signalled: true })).toBe(true)
  })

  const facts = {
    pending: true,
    stopped: false,
    questionOpen: false,
    repliesCanAnswer: false,
    userQueued: false,
    running: false,
    canSteer: false,
    canPauseGoal: false
  }
  it.each([
    [{}, 'enqueue'],
    [{ pending: false }, 'none'],
    [{ stopped: true }, 'none'],
    [{ questionOpen: true }, 'none'],
    [{ repliesCanAnswer: true }, 'none'],
    [{ userQueued: true }, 'drop'],
    [{ running: true }, 'cancelThenEnqueue'],
    [{ running: true, canSteer: true }, 'steer']
  ] as const)('selects the signal step for %j', (patch, expected) => {
    expect(waitStep('signal', { ...facts, ...patch })).toBe(expected)
  })
  it('stops even when a signal is suppressed', () => {
    expect(waitStep('stop', { ...facts, pending: false })).toBe('cancel')
    expect(waitStep('stop', { ...facts, questionOpen: true, canPauseGoal: true })).toBe('pauseGoal')
  })
})
