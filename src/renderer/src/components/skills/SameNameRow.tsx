import { Check } from 'lucide-react'
import type { SkillCopyName } from '../../../../shared/types'
import { plural, t } from '../../strings/t'
import { packColor, type fixedIn, type PlaceChange, type PlaceWorld } from './places'
import { keepCopyChange, type SameName, type SameNameCopy } from './tidy'
import { blockedText } from './tidy-text'

// `same` keeps what was decided on, since a copy turned off no longer shows as a second copy.
export type NameDecision = { same: SameName } & (
  | { kind: 'kept'; pack: string; change: PlaceChange; left: number }
  | { kind: 'both' }
  | { kind: 'renamed'; pack: string; to: string; previous: SkillCopyName }
)

export function SameNameRow({
  same,
  decision,
  world,
  fixed,
  busy,
  decide,
  undo,
  rename
}: {
  same: SameName
  decision: NameDecision | undefined
  world: PlaceWorld
  fixed: ReturnType<typeof fixedIn>
  busy: boolean
  decide: (decision: NameDecision) => void
  undo: (decision: NameDecision) => void
  rename: () => void
}): React.JSX.Element {
  const undoButton = (decision: NameDecision): React.JSX.Element => (
    <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => undo(decision)}>
      {t('skills.tidyUndo')}
    </button>
  )
  const changes = same.copies.map((copy) => keepCopyChange(same, copy, fixed))
  const blocked = changes.flatMap((change) => ('blocked' in change ? [change.blocked] : []))
  // When no copy can be the one kept, the row says why once instead of on each tile.
  const stuck = blocked.length === changes.length ? blocked[0] : undefined
  if (decision?.kind === 'renamed')
    return (
      <div className="skills-tidy-same-row">
        <b className="mono">{same.name}</b>
        <span className="skills-tidy-done">
          <Check aria-hidden="true" />
          {t('skills.tidyRenamed', { pack: decision.pack, name: decision.to })}
        </span>
        {undoButton(decision)}
      </div>
    )
  return (
    <div className="skills-tidy-same-row">
      <b className="mono">{same.name}</b>
      <span className="skills-muted">
        {same.calls > 0 ? plural('skills.tidySameCalls', same.calls) : t('skills.tidySameUnused')}
      </span>
      <div className="skills-tidy-acts">
        {decision ? (
          <>
            {decision.kind === 'both' && (
              <span className="skills-tidy-done">
                <Check aria-hidden="true" />
                {t('skills.tidyKeepingBoth')}
              </span>
            )}
            {undoButton(decision)}
          </>
        ) : (
          <>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => decide({ same, kind: 'both' })}
            >
              {t('skills.tidyKeepBoth')}
            </button>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={rename}>
              {t('skills.tidyRenameOne')}
            </button>
          </>
        )}
      </div>
      <div className="skills-tidy-copies">
        {same.copies.map((copy, index) => (
          <CopyTile
            key={copy.pack.id}
            same={same}
            copy={copy}
            change={changes[index]}
            decision={decision}
            world={world}
            busy={busy}
            decide={decide}
          />
        ))}
      </div>
      {!decision && stuck && (
        <span className="skills-tidy-blocked">{blockedText(stuck, same.name)}</span>
      )}
    </div>
  )
}

function CopyTile({
  same,
  copy,
  change,
  decision,
  world,
  busy,
  decide
}: {
  same: SameName
  copy: SameNameCopy
  change: ReturnType<typeof keepCopyChange>
  decision: NameDecision | undefined
  world: PlaceWorld
  busy: boolean
  decide: (decision: NameDecision) => void
}): React.JSX.Element {
  const kept = decision?.kind === 'kept' && decision.pack === copy.pack.id
  return (
    <button
      type="button"
      className={`skills-tidy-copy ${kept ? 'is-kept' : ''}`}
      aria-label={`${t('skills.tidyKeepThis')} · ${copy.pack.name}`}
      title={'blocked' in change ? blockedText(change.blocked, same.name) : undefined}
      disabled={busy || decision !== undefined || 'blocked' in change}
      onClick={() => {
        if (!('blocked' in change))
          decide({ same, kind: 'kept', pack: copy.pack.id, change, left: 0 })
      }}
    >
      <span className="skills-swatch" style={{ background: packColor(world.packs, copy.pack) }} />
      <span className="min-w-0">
        <b>{copy.pack.name}</b>
        <em className="truncate">{copy.skill.description}</em>
      </span>
      {kept ? (
        <span className="skills-tidy-done">
          <Check aria-hidden="true" />
          {t('skills.tidyKept')}
          {decision.left > 0 && ` · ${plural('skills.tidyLeftOn', decision.left)}`}
        </span>
      ) : decision?.kind === 'kept' ? (
        <span className="skills-muted">{t('skills.tidyCopyOff')}</span>
      ) : decision || 'blocked' in change ? null : (
        <span className="skills-tidy-keep">{t('skills.tidyKeepThis')}</span>
      )}
    </button>
  )
}
