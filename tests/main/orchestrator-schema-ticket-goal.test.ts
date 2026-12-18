import { expect, it } from 'vitest'
import { parseEvent } from '../../src/main/orchestrator/schema'
import type { OrchestratorEvent } from '../../src/shared/orchestrator/state'

const goalFrom = (provider: string): unknown => ({
  type: 'goal-added',
  at: '2026-12-11T09:00:00.000Z',
  goal: {
    id: 'g',
    text: 'Rotate the logs',
    source: {
      kind: 'ticket',
      ticket: {
        provider,
        id: 'OPS-7',
        title: 'Rotate the logs',
        url: 'https://team.atlassian.net/browse/OPS-7'
      }
    },
    urgent: false
  }
})

it('keeps a goal from a Jira ticket and still refuses an unknown provider', () => {
  expect(parseEvent(goalFrom('jira') as OrchestratorEvent)).toEqual(goalFrom('jira'))
  expect(parseEvent(goalFrom('trello') as OrchestratorEvent)).toBeNull()
})
