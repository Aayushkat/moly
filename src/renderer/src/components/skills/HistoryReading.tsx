import { RefreshCw } from 'lucide-react'
import { t } from '../../strings/t'
import type { SkillUsageState } from './hooks'

export function HistoryReading({
  reading,
  error
}: Pick<SkillUsageState, 'reading' | 'error'>): React.JSX.Element | null {
  if (error)
    return (
      <p role="alert" className="skills-note">
        {error}
      </p>
    )
  if (!reading) return null
  return (
    <div role="status" className="skills-loadbar">
      <RefreshCw aria-hidden className="size-4 animate-spin" />
      {t('skills.readingHistory')}{' '}
      <span className="text-faint">{t('skills.readingHistoryHint')}</span>
    </div>
  )
}
