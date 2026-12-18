import {
  Check,
  Cloud,
  FileText,
  GitBranch,
  Layers,
  Package,
  Plug,
  Trash2,
  TriangleAlert,
  type LucideIcon
} from 'lucide-react'
import type { SkillPack, SkillPackKind } from '../../../../shared/types'
import { sizeLabel, tokensLabel } from '../../format'
import { plural, t } from '../../strings/t'
import type { fixedIn, PlaceChange, PlaceRow } from './places'
import { isDeletable } from './pack-delete'
import { offChange, trimChange, type PlacedChange, type TidyCard } from './tidy'
import {
  blockedText,
  everywhereLine,
  packMeta,
  unknownUseText,
  type DecisionLine
} from './tidy-text'

const KIND_ICON: Record<SkillPackKind, LucideIcon> = {
  plugin: Plug,
  skillssh: Package,
  suite: GitBranch,
  synced: Cloud,
  family: Layers,
  single: FileText
}

// A change applied here stays on screen with its result until undone; `card` keeps what was
// decided on, since a pack turned off is no longer on in the place. A pack turned off with nothing
// left on can then be deleted from everywhere.
export interface PackDecision {
  card: TidyCard
  // What Undo reverses: only the places the change went through in.
  changes: PlacedChange[]
  off: boolean
  // Null for a plugin turned off from All spaces: its line counts the spaces still on now.
  line: DecisionLine | null
}

// A plugin seen from All spaces is turned off space by space; `spaces` counts those that have it
// on now, so a failed switch or a partial Undo reads right and Delete waits until it is none.
export interface Everywhere {
  spaces: number
  turnOff: () => void
}

type Decide = (change: PlaceChange, result: string, off: boolean) => void

export function TidyPackCard({
  card,
  decision,
  row,
  fixed,
  everywhere,
  twice,
  busy,
  decide,
  keep,
  undo,
  free,
  showSame,
  askDelete
}: {
  card: TidyCard
  decision: PackDecision | undefined
  row: PlaceRow
  fixed: ReturnType<typeof fixedIn>
  everywhere: Everywhere | null
  twice: number
  busy: boolean
  decide: Decide
  keep: () => void
  undo: () => void
  free: () => void
  showSame: () => void
  askDelete: () => void
}): React.JSX.Element {
  const { pack } = card
  const done =
    decision &&
    (decision.line ?? (everywhere && everywhereLine(decision.changes.length, everywhere.spaces)))
  const Icon = KIND_ICON[pack.kind]
  const unused = pack.skills.length - card.used.length
  const why =
    card.mark === 'unknown'
      ? `${unknownUseText(card.uncounted)}.`
      : card.lane === 'off'
        ? t('skills.tidyWhyOff')
        : card.lane === 'trim'
          ? t('skills.tidyWhyTrim', { unused, count: pack.skills.length })
          : t('skills.tidyWhyKeep', { used: card.used.length, count: pack.skills.length })
  const cost =
    card.lane === 'trim'
      ? t('skills.tidyCostUnused', {
          tokens: tokensLabel(card.tokens),
          unused: tokensLabel(card.saved)
        })
      : t('skills.tidyCost', { tokens: tokensLabel(card.tokens) })
  return (
    <article className={`skills-tidy-card ${decision ? 'is-done' : ''}`} aria-label={pack.name}>
      <div className="skills-tidy-card-head">
        <span className="skills-tidy-kind">
          <Icon aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h3>{pack.name}</h3>
          <p>{packMeta(pack)}</p>
        </div>
        {card.mark === 'new' && <span className="skills-tidy-mark">{t('skills.tidyNew')}</span>}
      </div>
      <p className="skills-tidy-why">
        {why} {cost}
      </p>
      {card.used.length > 0 && (
        <div className="skills-tidy-used">
          {card.used.slice(0, 3).map(({ name, calls }) => (
            <span key={name} className="skills-tidy-chip">
              {name}
              <em>{t('skills.calls', { count: calls })}</em>
            </span>
          ))}
        </div>
      )}
      {pack.kind === 'plugin' && pack.oldVersionsSize > 0 && (
        <p className="skills-tidy-extra">
          <Trash2 aria-hidden="true" />
          {t('skills.tidyOldVersions', { size: sizeLabel(pack.oldVersionsSize) })} ·{' '}
          <button type="button" className="skills-tidy-free" disabled={busy} onClick={free}>
            {t('skills.tidyFree')}
          </button>
        </p>
      )}
      {twice > 0 && (
        <p className="skills-tidy-extra">
          <TriangleAlert aria-hidden="true" />
          <button type="button" className="skills-tidy-link" onClick={showSame}>
            {plural('skills.tidyAlsoIn', twice)}
          </button>
        </p>
      )}
      {decision && done ? (
        <div className="skills-tidy-acts">
          <span className="skills-tidy-done">
            <Check aria-hidden="true" />
            {done.result}
            {done.left && ` · ${done.left}`}
          </span>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={undo}>
            {t('skills.tidyUndo')}
          </button>
          {decision.off && done.left === null && (
            <DeletePack pack={pack} busy={busy} askDelete={askDelete} />
          )}
          {everywhere && everywhere.spaces > 0 && (
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              onClick={everywhere.turnOff}
            >
              {t('skills.tidyTurnOffEverywhere')}
            </button>
          )}
        </div>
      ) : (
        <CardActions
          card={card}
          row={row}
          fixed={fixed}
          everywhere={everywhere}
          busy={busy}
          decide={decide}
          keep={keep}
          askDelete={askDelete}
        />
      )}
    </article>
  )
}

function DeletePack({
  pack,
  busy,
  askDelete
}: {
  pack: SkillPack
  busy: boolean
  askDelete: () => void
}): React.JSX.Element {
  return isDeletable(pack) ? (
    <button
      type="button"
      className="btn btn-ghost skills-danger"
      disabled={busy}
      onClick={askDelete}
    >
      <Trash2 aria-hidden="true" />
      {t('skills.deletePack')}
    </button>
  ) : (
    <span className="skills-tidy-blocked">{t('skills.deleteSyncedNote')}</span>
  )
}

function CardActions({
  card,
  row,
  fixed,
  everywhere,
  busy,
  decide,
  keep,
  askDelete
}: {
  card: TidyCard
  row: PlaceRow
  fixed: ReturnType<typeof fixedIn>
  everywhere: Everywhere | null
  busy: boolean
  decide: Decide
  keep: () => void
  askDelete: () => void
}): React.JSX.Element {
  const off = offChange(row, card, fixed)
  const trim = trimChange(card, fixed)
  const nowhere = everywhere?.spaces === 0
  const offAction = everywhere
    ? { label: t('skills.tidyTurnOffEverywhere'), run: everywhere.turnOff }
    : 'blocked' in off
      ? null
      : {
          label: t('skills.tidyTurnOff'),
          run: () => decide(off, t('skills.tidyOffIn', { place: row.scope.label }), true)
        }
  const turnOff = (primary: boolean): React.JSX.Element | null =>
    nowhere ? (
      <DeletePack pack={card.pack} busy={busy} askDelete={askDelete} />
    ) : (
      offAction && (
        <button
          type="button"
          className={`btn ${primary ? 'btn-primary' : 'btn-ghost'}`}
          disabled={busy}
          onClick={offAction.run}
        >
          {offAction.label}
        </button>
      )
    )
  const keepAll = (ghost: boolean): React.JSX.Element => (
    <button
      type="button"
      className={`btn ${ghost ? 'btn-ghost' : ''}`}
      disabled={busy}
      onClick={keep}
    >
      {t('skills.tidyKeepAll')}
    </button>
  )
  const primary =
    card.lane === 'keep' ? (
      keepAll(false)
    ) : card.lane === 'off' ? (
      turnOff(true)
    ) : 'blocked' in trim ? null : (
      <button
        type="button"
        className="btn btn-primary"
        disabled={busy}
        onClick={() => decide(trim, plural('skills.tidyKeptUsed', card.used.length), false)}
      >
        {plural('skills.tidyKeepUsed', card.used.length)}
      </button>
    )
  const blocked =
    card.lane === 'trim' && 'blocked' in trim
      ? trim.blocked
      : card.lane === 'off' && 'blocked' in off && !everywhere
        ? off.blocked
        : null
  return (
    <div className="skills-tidy-acts">
      {primary}
      {card.lane === 'keep' ? turnOff(false) : keepAll(primary !== null)}
      {blocked && (
        <span className="skills-tidy-blocked">{blockedText(blocked, card.pack.name)}</span>
      )}
      {nowhere && card.lane !== 'trim' && (
        <span className="skills-tidy-blocked">
          {t('skills.tidyOnInNoSpace', { name: card.pack.name })}
        </span>
      )}
    </div>
  )
}
