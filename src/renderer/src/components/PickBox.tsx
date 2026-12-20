import { refusalText, type BulkRefusal } from '../board-model'
import { togglePick, useMoly } from '../store'
import { t } from '../strings/t'

// A box that stays focusable when it cannot be picked, so its label still tells why.
export function PickBox({
  sessionId,
  name,
  worktree,
  refusal
}: {
  sessionId: string
  name: string
  worktree: string
  refusal: BulkRefusal | null
}): React.JSX.Element {
  const picked = useMoly((store) => store.boardPicks.includes(sessionId)) && refusal === null
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={picked}
      aria-disabled={refusal !== null}
      aria-label={
        refusal === null
          ? t('board.bulk.pick', { name, worktree })
          : t('board.bulk.cannotPick', { name, worktree, reason: refusalText(refusal) })
      }
      className="pick-box"
      onClick={() => {
        if (refusal === null) togglePick(sessionId)
      }}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <rect className="pick-frame" x="1.5" y="1.5" width="13" height="13" rx="3" />
        {picked && <path className="pick-tick" d="m4.6 8.2 2.3 2.3 4.6-4.8" />}
        {refusal !== null && <path className="pick-slash" d="M4 12 12 4" />}
      </svg>
    </button>
  )
}
