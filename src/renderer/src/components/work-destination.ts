import type { WorkDestination } from '../../../shared/orchestrator/destination'
import { resolveIdentity } from '../../../shared/overrides'
import { useMoly } from '../store'
import { useLoaded } from './skills/hooks'

export function useWorkDestination(projectId: string): {
  value: WorkDestination | null
  error: string | null
} {
  const project = useMoly((store) => store.state?.projects.find(({ id }) => id === projectId))
  const space = useMoly((store) => store.state?.spaces.find(({ id }) => id === project?.spaceId))
  // Read again once the GitHub account changes, so Connect shows its result.
  const accountId = project && space ? resolveIdentity(space, project).githubAccountId : null
  return useLoaded(
    () => window.moly.readWorkDestination(projectId),
    [projectId, accountId],
    'orchestrator.whereWorkGoes.loadFailed'
  )
}
