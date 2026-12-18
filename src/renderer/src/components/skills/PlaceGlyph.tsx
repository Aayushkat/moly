import { Box, Globe } from 'lucide-react'
import type { SkillsScope } from '../../../../shared/types'
import { useMoly } from '../../store'
import { SpaceMark } from '../SpaceMark'

export function PlaceGlyph({ scope }: { scope: SkillsScope }): React.JSX.Element {
  const place = scope.scope
  const space = useMoly((store) =>
    place.kind === 'space' ? store.state?.spaces.find(({ id }) => id === place.spaceId) : undefined
  )
  if (place.kind === 'base') return <Globe />
  if (place.kind === 'project') return <Box />
  return space ? <SpaceMark space={space} /> : <span />
}
