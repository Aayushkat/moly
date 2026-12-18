import { useState } from 'react'
import type { LibrarySkill } from '../../../../shared/types'
import { t } from '../../strings/t'

export function SkillPicker({
  skills,
  taken,
  disabled = false,
  pick
}: {
  skills: LibrarySkill[]
  taken: string[]
  disabled?: boolean
  pick: (name: string) => void
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const choices = skills.filter(
    (skill) =>
      !skill.error && !taken.includes(skill.name) && skill.name.toLowerCase().includes(needle)
  )
  return (
    <>
      <input
        autoFocus
        className="input mb-1.5 w-full"
        aria-label={t('work.panel.find')}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div className="preset-selection">
        {choices.length === 0 && (
          <p className="text-xs text-muted">
            {needle ? t('work.panel.noMatch') : t('skillFlows.addEmpty')}
          </p>
        )}
        {choices.map((skill) => (
          <button
            type="button"
            key={skill.name}
            className="preset-choice preset-add-choice"
            disabled={disabled}
            onClick={() => pick(skill.name)}
          >
            <span>
              <b className="font-medium">{skill.name}</b>
              <span className="block text-xs text-muted">{skill.description}</span>
            </span>
          </button>
        ))}
      </div>
    </>
  )
}
