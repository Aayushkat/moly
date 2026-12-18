import type { SkillPack, SkillUsage } from '../../../../shared/types'
import { tokensLabel } from '../../format'
import { t } from '../../strings/t'
import {
  packCalls,
  packColor,
  packTokens,
  skillCalls,
  skillHeat,
  usedCount,
  type PlaceSkills
} from './places'

export function PackTiles({
  packs,
  on,
  usage,
  open
}: {
  packs: readonly SkillPack[]
  on: PlaceSkills
  usage: SkillUsage | null
  open: (pack: SkillPack) => void
}): React.JSX.Element {
  const sorted = [...packs].sort((a, b) => packCalls(b, usage) - packCalls(a, usage))
  return (
    <div className="skills-tiles">
      {sorted.map((pack) => {
        const names = on.packs.get(pack.id)
        return (
          <button
            key={pack.id}
            type="button"
            aria-label={pack.name}
            className={`skills-tile${names ? '' : ' is-off'}`}
            onClick={() => open(pack)}
          >
            <span className="skills-tile-head">
              <span className="skills-swatch" style={{ background: packColor(packs, pack) }} />
              <span className="min-w-0 flex-1">
                <b>{pack.name}</b>
                <em>{t(`skills.packKind.${pack.kind}`)}</em>
              </span>
              <span className="num text-muted">
                {t('skills.packUsed', { used: names?.size ?? 0, count: pack.skills.length })}
              </span>
            </span>
            <span className="skills-dots">
              {pack.skills.map((skill) => (
                <i
                  key={skill.name}
                  title={skill.name}
                  className={`${skillHeat(skillCalls(pack, skill.name, usage))}${names?.has(skill.name) ? '' : ' is-off'}`}
                />
              ))}
            </span>
            <span className="skills-tile-foot">
              <span>
                {t('skills.tileUsed', { used: usedCount(pack, usage), count: pack.skills.length })}
              </span>
              <span className="num">
                {t('skills.tileTokens', { tokens: tokensLabel(packTokens(pack)) })}
              </span>
            </span>
          </button>
        )
      })}
    </div>
  )
}
