import { Activity, CircleHelp, CircleSlash, type LucideIcon } from 'lucide-react'
import { libraryUseLabel, type LibraryUse } from './library-usage'

// Each use state has its own icon so it never reads by colour alone.
const USE_ICONS: Record<LibraryUse['kind'], LucideIcon> = {
  counted: Activity,
  unused: CircleSlash,
  unknown: CircleHelp
}

export function SkillUse({ use, now }: { use: LibraryUse; now: Date }): React.JSX.Element {
  const Icon = USE_ICONS[use.kind]
  return (
    <p className={`skill-use is-${use.kind}`}>
      <Icon aria-hidden="true" />
      {libraryUseLabel(use, now)}
    </p>
  )
}
