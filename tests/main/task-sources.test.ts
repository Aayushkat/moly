import { expect, it } from 'vitest'
import { adoptableSources } from '../../src/main/task-sources'

it('offers only available worktrees and branches in input order', () => {
  expect(
    adoptableSources({
      trees: [
        { worktreePath: '/project', branch: 'main', prunable: false },
        { worktreePath: '/detached', branch: null, prunable: false },
        { worktreePath: '/prunable', branch: 'prunable', prunable: true },
        { worktreePath: null, branch: 'missing', prunable: false },
        { worktreePath: '/owned', branch: 'owned', prunable: false },
        { worktreePath: '/task', branch: 'task', prunable: false },
        { worktreePath: '/free', branch: 'free-tree', prunable: false },
        { worktreePath: '/another', branch: 'another-tree', prunable: false }
      ],
      branches: [
        'main',
        'prunable',
        'missing',
        'owned',
        'task',
        'task-branch',
        'free-tree',
        'free-branch',
        'another-tree',
        'another-branch'
      ],
      ownedPaths: ['/project', '/owned'],
      projectBranches: ['task', 'task-branch']
    })
  ).toEqual([
    { kind: 'worktree', branch: 'free-tree', worktreePath: '/free' },
    { kind: 'worktree', branch: 'another-tree', worktreePath: '/another' },
    { kind: 'branch', branch: 'free-branch' },
    { kind: 'branch', branch: 'another-branch' }
  ])
})
