import { Info } from 'lucide-react'
import { t } from '../../strings/t'

export function SessionNote({ grok = false }: { grok?: boolean }): React.JSX.Element {
  return (
    <p className="skills-note">
      <Info aria-hidden="true" />
      <span>{t(grok ? 'skills.grokNextMessage' : 'skills.nextSession')}</span>
    </p>
  )
}
