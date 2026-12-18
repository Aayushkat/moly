import type { ExistingTaskSource } from '../shared/types'

export function adoptableSources(input: {
  trees: Array<{ worktreePath: string | null; branch: string | null; prunable: boolean }>
  branches: string[]
  ownedPaths: string[]
  projectBranches: string[]
}): ExistingTaskSource[] {
  const sources: ExistingTaskSource[] = []
  for (const { worktreePath, branch, prunable } of input.trees) {
    if (
      worktreePath === null ||
      prunable ||
      !branch ||
      input.ownedPaths.includes(worktreePath) ||
      input.projectBranches.includes(branch)
    )
      continue
    sources.push({ kind: 'worktree', branch, worktreePath })
  }
  for (const branch of input.branches) {
    if (
      input.trees.some((tree) => tree.branch === branch) ||
      input.projectBranches.includes(branch)
    )
      continue
    sources.push({ kind: 'branch', branch })
  }
  return sources
}
