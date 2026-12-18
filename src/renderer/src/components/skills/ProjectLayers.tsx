import type { SkillPack } from '../../../../shared/types'
import { t } from '../../strings/t'
import { packColor, type PlaceWorld, type ProjectLayers } from './places'

const PART_CLASS = { space: 'is-faded', added: '', written: 'is-written' } as const

// The budget bar of a project: its space's part dimmed, what the project adds bright, and skills
// written in its repository in the accent colour.
export function ProjectBudget({
  world,
  layers,
  open
}: {
  world: PlaceWorld
  layers: ProjectLayers
  open: (pack: SkillPack) => void
}): React.JSX.Element {
  return (
    <>
      <div className="skills-stack" role="group" aria-label={t('skills.budget')}>
        {layers.parts.map(({ pack, layer, tokens }) => {
          const label =
            layer === 'written'
              ? t('skills.layerWritten')
              : t(`skills.layerPart.${layer}`, { name: pack?.name ?? t('skills.otherSkills') })
          return (
            <button
              key={`${pack?.id ?? ''}:${layer}`}
              type="button"
              aria-label={label}
              title={label}
              disabled={!pack}
              className={PART_CLASS[layer]}
              style={{
                flexGrow: tokens,
                background:
                  layer === 'written'
                    ? 'var(--accent)'
                    : pack
                      ? packColor(world.packs, pack)
                      : 'var(--muted)'
              }}
              onClick={() => pack && open(pack)}
            />
          )
        })}
      </div>
      <div className="skills-legend">
        <span>
          <i className="is-faded" />
          {t('skills.layerSpace', { space: layers.space.label })}
        </span>
        <span>
          <i />
          {t('skills.layerAdded')}
        </span>
        <span>
          <i className="is-written" />
          {t('skills.layerWritten')}
        </span>
      </div>
    </>
  )
}
