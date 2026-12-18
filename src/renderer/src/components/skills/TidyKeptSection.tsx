import { t } from '../../strings/t'
import type { TidyCard } from './tidy'
import { packMeta } from './tidy-text'

export function TidyKeptSection({
  cards,
  open,
  setOpen,
  busy,
  unkeep
}: {
  cards: readonly TidyCard[]
  open: boolean
  setOpen: (open: boolean) => void
  busy: boolean
  unkeep: (card: TidyCard) => void
}): React.JSX.Element {
  return (
    <details
      className="skills-tidy-kept"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        {t('skills.tidyKept')} <span className="num skills-muted">{cards.length}</span>
      </summary>
      <p className="skills-muted">{t('skills.tidyKeptHint')}</p>
      <ul>
        {cards.map((card) => (
          <li key={card.pack.id} aria-label={card.pack.name}>
            <b>{card.pack.name}</b>
            <span className="skills-muted">{packMeta(card.pack)}</span>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => unkeep(card)}
            >
              {t('skills.tidyUndo')}
            </button>
          </li>
        ))}
      </ul>
    </details>
  )
}
