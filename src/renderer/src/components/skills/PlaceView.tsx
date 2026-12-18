import type { PackSkill, SkillPack, SkillUsage } from '../../../../shared/types'
import { tokensLabel } from '../../format'
import { plural, t, tAround } from '../../strings/t'
import { ErrorBanner } from '../ErrorBanner'
import { PackMap } from './PackMap'
import { PackPanel } from './PackPanel'
import { PackTiles } from './PackTiles'
import { PlaceGlyph } from './PlaceGlyph'
import { ProjectBudget } from './ProjectLayers'
import { ProjectSkills } from './ProjectSkills'
import {
  fixedIn,
  packColor,
  placeBudget,
  projectLayers,
  spaceOf,
  type PlaceRow,
  type PlaceWorld
} from './places'

export type PlaceViewKind = 'packs' | 'tiles' | 'map'

const VIEWS = [
  ['packs', 'skills.viewPacks'],
  ['tiles', 'skills.viewTiles'],
  ['map', 'skills.viewMap']
] as const

const LEGEND_SIZE = 7

function whoGetsIt(world: PlaceWorld, row: PlaceRow): string {
  const place = row.scope.scope
  if (place.kind === 'base') return t('skills.whoBase')
  if (place.kind === 'space') return t(row.follows ? 'skills.whoFollows' : 'skills.whoSpace')
  const space = spaceOf(world, row.scope)
  return space ? t('skills.whoProject', { space: space.label }) : t('skills.whoSpace')
}

export function PlaceView({
  world,
  row,
  usage,
  view,
  focus,
  show,
  busy,
  message,
  switchSkill,
  askDelete,
  refresh
}: {
  world: PlaceWorld
  row: PlaceRow
  usage: SkillUsage | null
  view: PlaceViewKind
  focus: string | null
  show: (view: PlaceViewKind, focus: string | null) => void
  busy: boolean
  message: { text: string; error?: boolean } | null
  switchSkill: (pack: SkillPack, skill: PackSkill, on: boolean) => void
  askDelete: (pack: SkillPack) => void
  refresh: () => void
}): React.JSX.Element {
  const place = row.scope.scope
  const layers = projectLayers(world, row)
  const parts = placeBudget(world, row.on, usage)
  const total = Math.max(1, row.tokens)
  const colorOf = (pack: SkillPack | null): string =>
    pack ? packColor(world.packs, pack) : 'var(--muted)'
  const open = (pack: SkillPack): void => show('packs', pack.id)
  const focused = view === 'packs' ? world.packs.find((pack) => pack.id === focus) : undefined
  const skills = plural('skills.placeSkills', row.count)
  const tokens = t('skills.placeTokens', { tokens: tokensLabel(row.tokens) })
  const [before, between, after] = tAround('skills.placeLede', ['skills', 'tokens'])
  return (
    <section aria-label={t('skills.placePage')} className="skills-place-page">
      <header className="skills-head skills-library-head">
        <div>
          <h2>
            <PlaceGlyph scope={row.scope} />
            {row.scope.label}
          </h2>
          <p>{whoGetsIt(world, row)}</p>
        </div>
        <div className="seg" role="group" aria-label={t('skills.views')}>
          {VIEWS.map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              aria-pressed={view === kind}
              onClick={() => show(kind, null)}
            >
              {t(label)}
            </button>
          ))}
        </div>
      </header>
      <p className="skills-lede">
        {before}
        <b>{skills}</b>
        {between}
        <b>{tokens}</b>
        {after}
        {layers && (
          <>
            {' '}
            <span className="text-muted">
              {t('skills.layersLede', {
                space: layers.space.label,
                fromSpace: layers.fromSpace,
                added: layers.added
              })}
            </span>
          </>
        )}
      </p>
      {layers ? (
        <ProjectBudget world={world} layers={layers} open={open} />
      ) : (
        parts.length > 0 && (
          <>
            <div className="skills-stack" role="group" aria-label={t('skills.budget')}>
              {parts.map((part) => {
                const name = part.pack?.name ?? t('skills.otherSkills')
                const label = t('skills.budgetPart', { name, tokens: tokensLabel(part.tokens) })
                return (
                  <button
                    key={part.pack?.id ?? ''}
                    type="button"
                    aria-label={label}
                    title={label}
                    disabled={!part.pack}
                    className={part.idle ? 'is-idle' : undefined}
                    style={{ flexGrow: part.tokens, background: colorOf(part.pack) }}
                    onClick={() => part.pack && open(part.pack)}
                  />
                )
              })}
            </div>
            <div className="skills-legend">
              {parts.slice(0, LEGEND_SIZE).map((part) => (
                <span key={part.pack?.id ?? ''}>
                  <i
                    className={part.idle ? 'is-idle' : undefined}
                    style={{ background: colorOf(part.pack) }}
                  />
                  {part.pack?.name ?? t('skills.otherSkills')}
                  <em>{t('skills.share', { share: Math.round((100 * part.tokens) / total) })}</em>
                </span>
              ))}
            </div>
          </>
        )
      )}
      {place.kind === 'project' && (
        <ProjectSkills
          projectId={place.projectId}
          project={row.scope.label}
          usage={usage}
          created={refresh}
        />
      )}
      {message &&
        (message.error ? (
          <ErrorBanner message={message.text} />
        ) : (
          <p role="status" className="skills-note whitespace-pre-line">
            {message.text}
          </p>
        ))}
      {focused ? (
        <PackPanel
          pack={focused}
          color={colorOf(focused)}
          on={row.on.packs.get(focused.id) ?? new Set()}
          fixed={fixedIn(world, row.scope)}
          busy={busy}
          usage={usage}
          switchSkill={switchSkill}
          askDelete={() => askDelete(focused)}
          back={() => show('packs', null)}
        />
      ) : view === 'tiles' ? (
        <PackTiles packs={world.packs} on={row.on} usage={usage} open={open} />
      ) : (
        <>
          {view === 'packs' && <p className="skills-map-hint text-muted">{t('skills.mapHint')}</p>}
          <PackMap packs={world.packs} on={row.on} usage={usage} open={open} />
        </>
      )}
    </section>
  )
}
