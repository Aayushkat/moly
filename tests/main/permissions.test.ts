import { expect, it } from 'vitest'
import { fallbackOf } from '../../src/main/agents/adapters'
import { commandOf, modelessAnswer, pathsOf, pickOptionId } from '../../src/shared/permissions'
import type { PermissionRequest } from '../../src/shared/types'

const options = ['allow_always', 'allow_once', 'reject_once'].map((kind) => ({
  optionId: kind,
  kind
}))
it('pickOptionId: [allow_always, allow_once, reject_once] → allow_once / allow_always / reject_once; without allow_always, "allow_always" → null', () => {
  expect(pickOptionId(options, 'allow')).toBe('allow_once')
  expect(pickOptionId(options, 'allow_always')).toBe('allow_always')
  expect(pickOptionId(options, 'reject')).toBe('reject_once')
  expect(pickOptionId(options.slice(1), 'allow_always')).toBeNull()
})
it('pickOptionId uses fallback kinds without silently granting always-allow', () => {
  const fallback = [
    { optionId: 'persistent', kind: 'allow_always' },
    { optionId: 'temporary', kind: 'allow_session' },
    { optionId: 'deny', kind: 'reject_always' }
  ]
  expect(pickOptionId(fallback, 'allow')).toBe('temporary')
  expect(pickOptionId(fallback.slice(0, 1), 'allow')).toBeNull()
  expect(pickOptionId(fallback, 'reject')).toBe('deny')
  expect(
    pickOptionId(
      [
        { optionId: 'session', kind: 'allow_always' },
        { optionId: 'persistent', kind: 'allow_always' }
      ],
      'allow_always'
    )
  ).toBe('session')
  expect(pickOptionId([...fallback, ...options], 'reject')).toBe('reject_once')
  expect(pickOptionId([], 'reject')).toBeNull()
})

it('commandOf takes a string rawInput command first, then the title of an execute request', () => {
  const request = (toolCall: PermissionRequest['toolCall']): PermissionRequest => ({
    type: 'permission-request',
    askedAt: '2026-01-01T00:00:00.000Z',
    toolKind: null,
    requestId: 'request',
    sessionId: 'session',
    acpSessionId: 'acp-session',
    title: 'Run the tests',
    toolCall,
    options: []
  })
  const command = { toolCallId: 'tool', kind: 'execute' } as const
  expect(commandOf(request({ ...command, rawInput: { command: 'npm test' } }))).toBe('npm test')
  expect(commandOf(request({ ...command, rawInput: { command: ['npm', 'test'] } }))).toBe(
    'Run the tests'
  )
  expect(commandOf(request({ toolCallId: 'tool', kind: 'edit' }))).toBeNull()
  expect(commandOf(request(undefined))).toBeNull()
})

it('modelessAnswer: full approves every request, accept-edits only edits inside the worktree, ask nothing', () => {
  const answer = (
    policy: Parameters<typeof modelessAnswer>[0],
    kind: string | null,
    inside: boolean | null = true
  ): string | null => modelessAnswer(policy, kind, inside, options.slice(1))
  expect(answer('full', 'execute', null)).toBe('allow_once')
  expect(answer('full', 'edit', false)).toBe('allow_once')
  expect(answer('accept-edits', 'edit')).toBe('allow_once')
  expect(answer('accept-edits', 'edit', false)).toBeNull()
  expect(answer('accept-edits', 'edit', null)).toBeNull()
  expect(answer('accept-edits', 'execute')).toBeNull()
  expect(answer('accept-edits', null)).toBeNull()
  expect(answer('ask', 'execute', null)).toBeNull()
  expect(answer('ask', 'edit')).toBeNull()
  expect(answer('approve-for-me', 'edit')).toBeNull()
  expect(modelessAnswer('full', 'edit', true, [{ optionId: 'no', kind: 'reject_once' }])).toBeNull()
})

it('fallbackOf maps approve-for-me to accept-edits for Claude and Grok only', () => {
  expect(fallbackOf('grok', 'approve-for-me')).toBe('accept-edits')
  expect(fallbackOf('claude', 'approve-for-me')).toBe('accept-edits')
  expect(fallbackOf('codex', 'approve-for-me')).toBeUndefined()
  expect(fallbackOf('grok', 'full')).toBeUndefined()
})

it('pathsOf lists each location once and nothing for a shell request', () => {
  const request = (toolCall: PermissionRequest['toolCall']): PermissionRequest => ({
    type: 'permission-request',
    askedAt: '2026-01-01T00:00:00.000Z',
    toolKind: null,
    requestId: 'r',
    sessionId: 's',
    title: 'Edit file',
    acpSessionId: 'a',
    toolCall,
    options: []
  })
  expect(
    pathsOf(
      request({ toolCallId: 't', locations: [{ path: '/a' }, { path: '/a' }, { path: '/b' }] })
    )
  ).toEqual(['/a', '/b'])
  expect(
    pathsOf(request({ toolCallId: 't', kind: 'execute', locations: [{ path: '/a' }] }))
  ).toEqual([])
})
