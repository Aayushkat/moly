import type { SentGroup } from '../../src/shared/orchestrator/state'
import type { PullRequest } from '../../src/shared/pull-requests'

export function pullOf(patch: Partial<PullRequest> = {}): PullRequest {
  return {
    number: 409,
    url: 'https://github.com/acme/shop/pull/409',
    branch: 'moly/checkout',
    base: 'main',
    head: 'a'.repeat(40),
    author: 'pat',
    draft: false,
    updatedAt: '2026-11-16T09:00:00Z',
    checks: { state: 'passing', failed: 0 },
    review: null,
    conflict: false,
    unresolved: 0,
    reviewers: [],
    ...patch
  }
}

export function sentOf(patch: Partial<SentGroup> = {}): SentGroup {
  return {
    number: 7,
    url: 'https://github.com/acme/shop/pull/7',
    branch: 'ready-to-send-abc',
    target: 'main',
    head: 'b'.repeat(40),
    pushedAt: '2026-11-16T08:00:00.000Z',
    taskIds: ['a'],
    remarks: 0,
    failedRounds: 0,
    ...patch
  }
}
