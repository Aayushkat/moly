import { LayoutGrid, Trash2 } from 'lucide-react'
import type { PackSkill, SkillPack, SkillUsage } from '../../../../shared/types'
import { plural, t, type StringKey } from '../../strings/t'
import { isDeletable } from './pack-delete'
import { skillCalls, type Fixed } from './places'

const FIXED_WHY: Record<Fixed, StringKey> = {
  plugin: 'skills.pluginSkill',
  space: 'skills.fromSpace',
  unmanaged: 'skills.foreign'
}

export function PackPanel({
  pack,
  color,
  on,
  fixed,
  busy,
  usage,
  switchSkill,
  askDelete,
  back
}: {
  pack: SkillPack
  color: string
  on: ReadonlySet<string>
  fixed: (pack: SkillPack, name: string) => Fixed | null
  busy: boolean
  usage: SkillUsage | null
  switchSkill: (pack: SkillPack, skill: PackSkill, on: boolean) => void
  askDelete: () => void
  back: () => void
}): React.JSX.Element {
  const calls = pack.skills.map((skill) => skillCalls(pack, skill.name, usage))
  const most = Math.max(1, ...calls)
  return (
    <section className="skills-panel" aria-label={pack.name}>
      <div className="skills-panel-head">
        <span className="skills-swatch" style={{ background: color }} />
        <h3>{pack.name}</h3>
        <span className="text-muted">
          {plural('skills.panelMeta', pack.skills.length, {
            kind: t(`skills.packKind.${pack.kind}`)
          })}
        </span>
        <span className="ml-auto" />
        {isDeletable(pack) && (
          <button
            type="button"
            className="btn btn-ghost skills-danger"
            disabled={busy}
            onClick={askDelete}
          >
            <Trash2 aria-hidden="true" />
            {t('skills.deletePack')}
          </button>
        )}
        <button type="button" className="btn btn-ghost" onClick={back}>
          <LayoutGrid aria-hidden="true" />
          {t('skills.backToMap')}
        </button>
      </div>
      <ul>
        {pack.skills.map((skill, index) => {
          const reason = fixed(pack, skill.name)
          return (
            <li key={skill.name}>
              {reason ? (
                <span className="skills-fixed" title={t(FIXED_WHY[reason], { pack: pack.name })}>
                  {t(`skills.fixedWord.${reason}`)}
                </span>
              ) : (
                <button
                  type="button"
                  className="toggle"
                  role="switch"
                  aria-label={t('skills.switchLabel', { name: skill.name })}
                  aria-checked={on.has(skill.name)}
                  disabled={busy}
                  onClick={() => switchSkill(pack, skill, !on.has(skill.name))}
                />
              )}
              <span className="min-w-0">
                <b>{skill.name}</b>
                <p className="truncate">{skill.description}</p>
              </span>
              <span className="skills-use num">
                {calls[index] > 0 ? (
                  <>
                    <span className="skills-use-bar" aria-hidden="true">
                      <span style={{ width: `${(100 * calls[index]) / most}%` }} />
                    </span>
                    {t('skills.calls', { count: calls[index] })}
                  </>
                ) : (
                  <span className="text-faint">{t('skills.unused')}</span>
                )}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
