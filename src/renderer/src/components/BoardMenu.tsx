import { Gauge, HardDrive, Inbox, Layers, Moon, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { sidebarItems } from '../../../shared/sidebar-order'
import { canBeFreed } from '../../../shared/storage'
import type { AppState } from '../../../shared/types'
import {
  filterRowSelected,
  liveFilter,
  menuCounts,
  nowBadge,
  withPullCounts,
  type BoardPageId
} from '../board-menu'
import { badgeLabel, sizeLabel } from '../format'
import { useBoardModel, useBoardPulls } from '../hooks'
import { filterBoard, showBoardPage, useMoly } from '../store'
import { t } from '../strings/t'
import { SpaceMark } from './SpaceMark'

export function BoardMenu({ state }: { state: AppState }): React.JSX.Element {
  const view = useMoly((store) => store.boardView)
  const model = useBoardModel(
    state,
    useMoly((store) => store.lastLine)
  )
  const filter = { ...view, spaceId: liveFilter(view, state.spaces) }
  const counts = withPullCounts(menuCounts(model, filter.spaceId), useBoardPulls(state).rows)
  const badge = nowBadge(counts)
  const freeable = canBeFreed(useMoly((store) => store.storageAdvice))
  const pageRow = (page: BoardPageId, Icon: LucideIcon, trail?: ReactNode): React.JSX.Element => (
    <MenuRow
      label={t(`boardMenu.${page}`)}
      icon={<Icon />}
      selected={view.page === page}
      current="page"
      onClick={() => showBoardPage(page)}
      trail={trail}
    />
  )
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden pt-1 pb-2">
      {pageRow(
        'now',
        Inbox,
        badge?.kind === 'waiting' ? (
          <Badge count={badge.count} />
        ) : (
          badge && <Count count={badge.count} title={t('board.running', { count: badge.count })} />
        )
      )}
      {pageRow('idle', Moon, counts.idle > 0 && <Count count={counts.idle} />)}
      <h2 className="mx-4 mt-4 mb-1 text-[11px] font-semibold text-muted">
        {t('boardMenu.filter')}
      </h2>
      <div role="group" aria-label={t('boardMenu.filter')}>
        <MenuRow
          label={t('boardMenu.allSpaces')}
          icon={<Layers />}
          selected={filterRowSelected(filter, null)}
          current="true"
          onClick={() => filterBoard(null)}
        />
        {sidebarItems(state.spaces).map((space) => {
          const waiting = counts.waitingBySpace[space.id] ?? 0
          return (
            <MenuRow
              key={space.id}
              label={space.name}
              name={t('boardMenu.onlySpace', { space: space.name })}
              icon={<SpaceMark space={space} />}
              selected={filterRowSelected(filter, space.id)}
              current="true"
              onClick={() => filterBoard(space.id)}
              trail={waiting > 0 && <Badge count={waiting} />}
            />
          )
        })}
      </div>
      <h2 className="mx-4 mt-4 mb-1 text-[11px] font-semibold text-muted">
        {t('boardMenu.thisMac')}
      </h2>
      {pageRow('accounts', Gauge)}
      {pageRow(
        'storage',
        HardDrive,
        freeable > 0 && (
          <span className="num text-[11px] text-muted" title={t('storage.freeTitle')}>
            {sizeLabel(freeable)}
          </span>
        )
      )}
    </div>
  )
}

// A space row is named apart from the space's own tab above it.
function MenuRow(props: {
  label: string
  name?: string
  icon: ReactNode
  selected: boolean
  current: 'page' | 'true'
  trail?: ReactNode
  onClick: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      className={`side-row row w-[calc(100%-16px)] ${props.selected ? 'is-selected' : ''}`}
      aria-current={props.selected ? props.current : undefined}
      aria-label={props.name}
      onClick={props.onClick}
    >
      {props.icon}
      <span className="min-w-0 flex-1 truncate text-left">{props.label}</span>
      {props.trail}
    </button>
  )
}

function Badge({ count }: { count: number }): React.JSX.Element {
  return (
    <span className="badge" title={t('board.needYou', { count })}>
      {badgeLabel(count)}
    </span>
  )
}

function Count({ count, title }: { count: number; title?: string }): React.JSX.Element {
  return (
    <span className="num text-[11px] text-muted" title={title}>
      {count}
    </span>
  )
}
