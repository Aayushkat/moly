import { describe, expect, it } from 'vitest'
import { withoutBacklog, type BacklogFile } from '../../src/shared/orchestrator/backlog-migration'
import { newOrchestrator } from '../../src/shared/orchestrator/state'

const at = '2026-11-17T09:00:00.000Z'
const now = '2026-11-17T10:00:00.000Z'

function file(overrides: Partial<BacklogFile> = {}): BacklogFile {
  return { ...newOrchestrator('p', []), backlog: [], ...overrides }
}

describe('withoutBacklog', () => {
  it('turns ready items into goals with their details, in order', () => {
    const { state } = withoutBacklog(
      file({
        backlog: [
          { id: 'a', title: 'Fix it', details: 'Why', ready: true },
          { id: 'b', title: 'Later', details: '', ready: false },
          { id: 'c', title: 'Also', details: '', ready: true }
        ]
      }),
      now
    )
    expect(state.goals.map(({ text, source, addedAt }) => [text, source, addedAt])).toEqual([
      ['Fix it\n\nWhy', { kind: 'words' }, now],
      ['Also', { kind: 'words' }, now]
    ])
  })

  it('lists the items that are not ready once, with their details', () => {
    const { state } = withoutBacklog(
      file({ backlog: [{ id: 'b', title: 'Later', details: 'More', ready: false }] }),
      now
    )
    expect(state.log).toEqual([
      {
        type: 'backlog-retired',
        at: now,
        items: [{ title: 'Later', details: 'More' }],
        modeSwitched: false
      }
    ])
  })

  it('switches a project that took the whole backlog and says so', () => {
    const base = newOrchestrator('p', [])
    const { state } = withoutBacklog(
      file({ settings: { ...base.settings, takesWorkFrom: 'whole-backlog' } }),
      now
    )
    expect(state.settings.takesWorkFrom).toBe('only-given')
    expect(state.log).toMatchObject([{ type: 'backlog-retired', items: [], modeSwitched: true }])
  })

  it('leaves items already taken to their goals and a ticket mode as it is', () => {
    const base = newOrchestrator('p', [])
    const { state: taken } = withoutBacklog(
      file({
        settings: { ...base.settings, takesWorkFrom: 'ready-for-agents' },
        goals: [
          {
            id: 'g',
            text: 'Fix it',
            source: { kind: 'backlog', itemId: 'a' },
            urgent: false,
            addedAt: at,
            plan: { state: 'planned' }
          }
        ],
        backlog: [{ id: 'a', title: 'Fix it', details: '', ready: true }]
      }),
      now
    )
    expect(taken.goals).toHaveLength(1)
    expect(taken.log).toEqual([])
    expect(taken.settings.takesWorkFrom).toBe('ready-for-agents')
  })

  it('lists ready items instead when the project took only what it was given', () => {
    const base = newOrchestrator('p', [])
    const { state } = withoutBacklog(
      file({
        settings: { ...base.settings, takesWorkFrom: 'only-given' },
        backlog: [{ id: 'a', title: 'Fix it', details: '', ready: true }]
      }),
      now
    )
    expect(state.goals).toEqual([])
    expect(state.log).toMatchObject([
      { type: 'backlog-retired', items: [{ title: 'Fix it' }], modeSwitched: false }
    ])
  })

  it('does nothing for an empty backlog', () => {
    expect(withoutBacklog(file(), now).state).toEqual(newOrchestrator('p', []))
  })
})
