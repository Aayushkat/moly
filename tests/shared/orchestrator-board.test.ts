import { expect, it } from 'vitest'
import { boardHasWork, newOrchestrator } from '../../src/shared/orchestrator/state'

it('counts a board with nothing on it as empty', () => {
  expect(boardHasWork(newOrchestrator('p1', []))).toBe(false)
})

it.each([
  [
    'goals',
    {
      goals: [
        {
          id: 'g',
          text: 'g',
          source: { kind: 'words' as const },
          urgent: false,
          addedAt: '2026-11-17T09:00:00.000Z',
          plan: { state: 'planned' as const }
        }
      ]
    }
  ],
  ['tasks', { tasks: [{ id: 't' }] }],
  ['questions', { questions: [{ id: 'q' }] }],
  ['stops', { stops: [{ id: 's' }] }],
  ['lessons', { lessons: [{ id: 'l' }] }]
])('counts %s as work', (_name, part) => {
  expect(boardHasWork({ ...newOrchestrator('p1', []), ...part } as never)).toBe(true)
})
