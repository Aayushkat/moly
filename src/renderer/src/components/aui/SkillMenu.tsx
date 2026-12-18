import { useEffect, useRef } from 'react'
import { skillTrigger, skillOptionId, type MenuSkill } from '../../skill-menu'
import type { AgentKind } from '../../../../shared/types'
import { t } from '../../strings/t'

interface SkillMenuProps {
  id: string
  agent: AgentKind
  empty: boolean
  matches: MenuSkill[]
  active: number
  onActive: (index: number) => void
  onPick: (skill: MenuSkill) => void
  onOpenSkills: () => void
}

export function SkillMenu({
  id,
  agent,
  empty,
  matches,
  active,
  onActive,
  onPick,
  onOpenSkills
}: SkillMenuProps): React.JSX.Element {
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active])
  return (
    <div
      className="pop right-0 bottom-full left-0 mb-2 max-h-60 overflow-auto"
      // Keeps the caret in the message while the menu is clicked.
      onMouseDown={(event) => event.preventDefault()}
    >
      {empty ? (
        <p className="flex flex-wrap items-center gap-x-2 px-2 py-1.5 text-xs text-muted">
          {t('chat.skillMenuNone')}
          <button type="button" className="link" onClick={onOpenSkills}>
            {t('chat.skillMenuOpen')}
          </button>
        </p>
      ) : matches.length === 0 ? (
        <p role="status" className="px-2 py-1.5 text-xs text-muted">
          {t('skills.noMatch')}
        </p>
      ) : (
        <div ref={list} id={id} role="listbox" aria-label={t('chat.skillMenu')}>
          {matches.map((skill, index) => (
            <div
              key={skill.name}
              id={skillOptionId(id, skill.name)}
              role="option"
              aria-selected={index === active}
              className={`menu-item ${index === active ? 'bg-sel' : ''}`}
              onMouseMove={() => index !== active && onActive(index)}
              onClick={() => onPick(skill)}
            >
              <span className="num shrink-0 text-[13px]">
                {skillTrigger(agent)}
                {skill.name}
              </span>
              <span className="min-w-0 flex-1 truncate text-xs text-muted">
                {skill.description}
              </span>
              {skill.pack && <span className="shrink-0 text-[11px] text-muted">{skill.pack}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
