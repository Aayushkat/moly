import { AlertCircle, Sparkles } from 'lucide-react'
import type { SkillPack, SkillUsage } from '../../../../shared/types'
import { tokensLabel } from '../../format'
import { openSkillsPage } from '../../store'
import { plural, t } from '../../strings/t'
import { NewSkillsBanner } from './NewSkillsBanner'
import { PlaceGlyph } from './PlaceGlyph'
import { overviewModel } from './overview'
import { packColor, packTokens, type PlaceRow, type PlaceWorld } from './places'
import { SessionNote } from './SessionNote'
import { describeSuggestion } from './tidy-text'
import type { TidySuggestion } from './tidy'

const SUGGESTIONS = 4

function Panel({
  title,
  hint,
  action,
  className,
  children
}: {
  title: string
  hint?: string
  action?: React.ReactNode
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className={`skills-overview-panel ${className ?? ''}`}>
      <header>
        <h3>{title}</h3>
        {hint && <span>{hint}</span>}
        {action}
      </header>
      {children}
    </section>
  )
}

function Swatch({ color }: { color: string }): React.JSX.Element {
  return <span className="skills-swatch" style={{ background: color }} />
}

export function OverviewView({
  world,
  rows,
  usage,
  suggestions,
  refresh
}: {
  world: PlaceWorld
  rows: readonly PlaceRow[]
  usage: SkillUsage | null
  suggestions: readonly TidySuggestion[]
  refresh: () => Promise<void>
}): React.JSX.Element {
  const now = new Date()
  const model = overviewModel(world, rows, usage, now)
  const colorOf = (pack: SkillPack | null): string =>
    pack ? packColor(world.packs, pack) : 'var(--muted)'
  const days = usage?.days ?? []
  const peak = Math.max(1, ...days.map(({ calls }) => calls))
  const widest = Math.max(1, ...rows.map(({ tokens }) => tokens))
  const peakCalls = model.top[0]?.calls ?? 1
  const lead =
    model.total === 0
      ? t('skills.overviewNoSkills')
      : [
          t('skills.overviewLedeUse', { used: model.used, total: model.total }),
          model.base &&
            t('skills.overviewLedeBase', {
              skills: plural('skills.placeSkills', model.base.count),
              tokens: tokensLabel(model.base.tokens)
            })
        ]
          .filter(Boolean)
          .join(' ')
  return (
    <>
      <header className="skills-overview-head">
        <h2>{t('skills.overviewTitle')}</h2>
        <p className="skills-overview-lede">{lead}</p>
        {model.learning && <p className="skills-overview-aside">{t('skills.overviewLearning')}</p>}
      </header>
      <NewSkillsBanner
        targets={world.scopes.find(({ scope }) => scope.kind === 'base')?.targets ?? []}
        everywhere={world.scopes.flatMap((scope) => scope.targets)}
        library={new Set(world.skills.map((skill) => skill.name))}
        refresh={refresh}
      />
      <SessionNote />
      <div className="skills-overview">
        <Panel
          className="is-wide"
          title={t('skills.overviewDays')}
          hint={t('skills.overviewDaysHint')}
        >
          <div className="skills-chart">
            {days.map(({ day, calls }) => (
              <span
                key={day}
                className="skills-bar"
                style={{ height: `${calls ? Math.max(3, (100 * calls) / peak) : 0}%` }}
                title={plural('skills.overviewBar', calls, { day })}
              />
            ))}
          </div>
          <div className="skills-axis">
            <span>{days[0]?.day.slice(5)}</span>
            <span>{days[Math.floor(days.length / 2)]?.day.slice(5)}</span>
            <span>{t('skills.overviewToday')}</span>
          </div>
        </Panel>
        <Panel
          title={t('skills.overviewSuggests')}
          action={
            <button
              type="button"
              className="skills-overview-link"
              onClick={() => openSkillsPage('tidy')}
            >
              {t('skills.overviewOpenTidy')}
            </button>
          }
        >
          {suggestions.length === 0 ? (
            <p className="skills-muted">{t('skills.overviewNothingToTidy')}</p>
          ) : (
            <ul className="skills-overview-suggest">
              {suggestions.slice(0, SUGGESTIONS).map((suggestion) => {
                const { title, why } = describeSuggestion(suggestion)
                const saved = suggestion.kind === 'clash' ? 0 : suggestion.saved
                return (
                  <li key={title}>
                    <span className="skills-overview-sgi">
                      {suggestion.kind === 'clash' ? <AlertCircle /> : <Sparkles />}
                    </span>
                    <div>
                      <b>{title}</b>
                      <p>{why}</p>
                    </div>
                    {saved > 0 && (
                      <span className="num skills-muted">
                        {t('skills.overviewSaved', { tokens: tokensLabel(saved) })}
                      </span>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </Panel>
        <Panel title={t('skills.overviewMostUsed')} hint={t('skills.overviewMostUsedHint')}>
          {model.top.length === 0 && <p className="skills-muted">{t('skills.overviewNoCalls')}</p>}
          {model.top.map((use) => (
            <div key={use.name} className="skills-use-row">
              <Swatch color={colorOf(use.pack)} />
              <span className="skills-use-name">{use.name}</span>
              <span className="skills-overview-meter">
                <span style={{ width: `${(100 * use.calls) / peakCalls}%` }} />
              </span>
              <span className="num">{use.calls}</span>
            </div>
          ))}
        </Panel>
        <Panel title={t('skills.overviewFading')} hint={t('skills.overviewFadingHint')}>
          {model.fading.length === 0 && (
            <p className="skills-muted">{t('skills.overviewNothingFading')}</p>
          )}
          {model.fading.map((use) => (
            <div key={use.name} className="skills-use-row">
              <Swatch color={colorOf(use.pack)} />
              <span className="skills-use-name">{use.name}</span>
              <span className="skills-muted">{plural('skills.daysAgo', use.daysAgo)}</span>
              <span className="num skills-muted">{t('skills.calls', { count: use.calls })}</span>
            </div>
          ))}
        </Panel>
        <Panel
          title={t('skills.overviewNever')}
          hint={
            model.never.length === 0
              ? undefined
              : plural('skills.overviewNeverHint', model.neverSkills, {
                  packs: plural('skills.overviewNeverPacks', model.never.length)
                })
          }
        >
          {model.never.length === 0 && (
            <p className="skills-muted">
              {t(
                world.packs.length === 0 ? 'skills.overviewNoSkills' : 'skills.overviewNothingNever'
              )}
            </p>
          )}
          {model.never.map((pack) => (
            <div key={pack.id} className="skills-use-row">
              <Swatch color={colorOf(pack)} />
              <span className="skills-use-name">{pack.name}</span>
              <span className="num skills-muted">
                {plural('skills.placeSkills', pack.skills.length)}
              </span>
              <span className="num skills-muted">
                {t('skills.tileTokens', { tokens: tokensLabel(packTokens(pack)) })}
              </span>
            </div>
          ))}
        </Panel>
        <Panel
          className="is-full"
          title={t('skills.overviewPlaces')}
          hint={t('skills.overviewPlacesHint')}
        >
          <div className="skills-overview-places">
            {rows.map((row) => (
              <button
                key={row.key}
                type="button"
                className="skills-overview-place"
                onClick={() => openSkillsPage(row.key)}
              >
                <PlaceGlyph scope={row.scope} />
                <span className="skills-place-label">{row.scope.label}</span>
                <span className="num">{row.count}</span>
                <span className="skills-overview-meter">
                  <span style={{ width: `${(100 * row.tokens) / widest}%` }} />
                </span>
                <span className="num skills-muted">{tokensLabel(row.tokens)}</span>
              </button>
            ))}
          </div>
        </Panel>
      </div>
      <p className="skills-overview-aside">{t('skills.overviewCounted')}</p>
    </>
  )
}
