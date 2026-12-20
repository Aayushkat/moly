import { useAuiState } from '@assistant-ui/react'
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type RefObject
} from 'react'
import { dayOf } from '../../../../shared/day'
import { useNow } from '../../hooks'
import { messageTimeLabel } from '../../format'
import { dayName, dayRange, foldSummary } from '../../chat-folds'
import type { FoldMarker } from '../../chat-thread'
import { monthName, foldMonths } from '../../rail-months'
import { plural, t } from '../../strings/t'
import {
  columnPixels,
  entryAt,
  groupSpans,
  railEntries,
  railLayout,
  RAIL_LABEL_ROOM,
  turnsOnScreen,
  type ChatTurn,
  type MonthDigest,
  type RailEntry
} from '../../turn-rail'

const RAIL_PAD = 12
const CARD_LIFT = 40
const CARD_MARGIN = 8

interface RailView {
  overflows: boolean
  height: number
  onScreen: number[]
}

// A month entry shares its id with its first day's marker; the kind keeps the two apart.
const railKey = ({ kind, id }: RailEntry): string => `${kind}:${id}`

const HIDDEN: RailView = { overflows: false, height: 0, onScreen: [] }

// Tops of the rendered messages (MessagePrimitive.Root marks each with data-message-id) from the
// viewport's top, in the units of its scrollTop.
function messageOffsets(viewport: HTMLElement): Map<string, number> {
  const top = viewport.getBoundingClientRect().top
  return new Map(
    [...viewport.querySelectorAll<HTMLElement>('[data-message-id]')].map((element) => [
      element.dataset.messageId ?? '',
      columnPixels(element.getBoundingClientRect().top - top, viewport.currentCSSZoom)
    ])
  )
}

function sameView(a: RailView, b: RailView): boolean {
  return (
    a.overflows === b.overflows &&
    a.height === b.height &&
    a.onScreen.length === b.onScreen.length &&
    a.onScreen.every((index, at) => b.onScreen[at] === index)
  )
}

// The viewport's first child is the chat column; a jumped-to message lands below its top padding,
// where the first message sits.
function columnOf(viewport: HTMLElement): HTMLElement | null {
  return viewport.firstElementChild instanceof HTMLElement ? viewport.firstElementChild : null
}

// Positions are measured at most once a frame, on scroll and when the viewport or chat column resizes.
export function TurnRail({
  viewportRef,
  onToggleFold
}: {
  viewportRef: RefObject<HTMLDivElement | null>
  onToggleFold: (id: string) => void
}): React.JSX.Element | null {
  const messages = useAuiState((state) => state.thread.messages)
  const today = dayOf(useNow())
  const entries = useMemo(() => foldMonths(railEntries(messages), today), [messages, today])
  const entriesRef = useRef(entries)
  const [view, setView] = useState(HIDDEN)
  const [hovered, setHovered] = useState<string>()

  useLayoutEffect(() => {
    entriesRef.current = entries
  })

  const measure = useCallback(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const offsets = messageOffsets(viewport)
    const starts = entriesRef.current.map(({ id }) => offsets.get(id) ?? Infinity)
    const next = {
      overflows: viewport.scrollHeight > viewport.clientHeight,
      height: viewport.clientHeight,
      onScreen: turnsOnScreen(starts, viewport.clientHeight)
    }
    setView((previous) => (sameView(previous, next) ? previous : next))
  }, [viewportRef])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    // The rail precedes the viewport, whose ref is not set yet during the rail's first layout effect.
    measure()
    let frame = 0
    const schedule = (): void => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(measure)
    }
    viewport.addEventListener('scroll', schedule, { passive: true })
    const resize = new ResizeObserver(schedule)
    resize.observe(viewport)
    const column = columnOf(viewport)
    if (column) resize.observe(column)
    return () => {
      cancelAnimationFrame(frame)
      viewport.removeEventListener('scroll', schedule)
      resize.disconnect()
    }
  }, [viewportRef, measure])

  const slots = useMemo(
    () => railLayout(entries, view.height - 2 * RAIL_PAD),
    [entries, view.height]
  )
  const groups = useMemo(() => groupSpans(entries, slots), [entries, slots])
  const bottom = slots.length > 0 ? slots[slots.length - 1].top + slots[slots.length - 1].height : 0

  const shown = view.overflows && entries.length > 0

  const pick = ({ clientY, currentTarget }: PointerEvent<HTMLDivElement>): number | undefined =>
    entryAt(
      slots,
      columnPixels(
        clientY - currentTarget.getBoundingClientRect().top,
        currentTarget.currentCSSZoom
      ) - RAIL_PAD
    )

  const jump = (index: number | undefined): void => {
    const viewport = viewportRef.current
    if (!viewport || index === undefined) return
    const offset = messageOffsets(viewport).get(entries[index].id)
    const column = columnOf(viewport)
    const gap = column ? parseFloat(getComputedStyle(column).paddingTop) || 0 : 0
    if (offset !== undefined) viewport.scrollTop += offset - gap
  }

  const press = (index: number | undefined): void => {
    jump(index)
    const entry = index === undefined ? undefined : entries[index]
    if (entry?.kind === 'bar') onToggleFold(entry.id)
  }

  const hoveredAt = entries.findIndex((entry) => railKey(entry) === hovered)
  const hoveredEntry = entries[hoveredAt]

  // The column is always there so the chat keeps its width when the rail appears.
  return (
    <div aria-hidden className="relative w-6 flex-none select-none">
      {shown && (
        <div
          data-chat-rail
          className="absolute inset-x-0 top-0 cursor-pointer"
          style={{ height: bottom + 2 * RAIL_PAD }}
          onPointerDown={(event) => {
            if (event.button !== 0) return
            event.currentTarget.setPointerCapture(event.pointerId)
            press(pick(event))
          }}
          onPointerMove={(event) => {
            const index = pick(event)
            setHovered(index === undefined ? undefined : railKey(entries[index]))
            if (event.currentTarget.hasPointerCapture(event.pointerId)) jump(index)
          }}
          onPointerUp={(event) => event.currentTarget.releasePointerCapture(event.pointerId)}
          onPointerCancel={() => setHovered(undefined)}
          onPointerLeave={(event) => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) setHovered(undefined)
          }}
        >
          {groups.map(({ id, top, height }) => (
            <span
              key={id}
              data-rail-group={id}
              className="absolute left-[3px] w-px bg-line"
              style={{ top: RAIL_PAD + top, height }}
            />
          ))}
          {entries.map((entry, index) => {
            const onScreen = view.onScreen.includes(index)
            const hover = index === hoveredAt
            const tone = hover ? 'bg-fg' : onScreen ? 'bg-muted' : 'bg-faint'
            const size =
              entry.kind === 'month'
                ? `h-3 ${hover ? 'w-[22px]' : 'w-5'} rounded-[4px]`
                : entry.kind === 'bar'
                  ? `h-1.5 ${hover ? 'w-5' : 'w-4'} rounded-[2px] ${entry.open ? 'ring-1 ring-fg' : ''}`
                  : `h-0.5 ${hover ? 'w-[18px]' : 'w-3'} rounded-[1px]`
            const top = RAIL_PAD + slots[index].top
            return (
              <Fragment key={railKey(entry)}>
                {entry.kind !== 'month' && entry.label && (
                  <span
                    data-rail-label
                    className="absolute inset-x-0 text-center text-[10px] leading-3 text-muted"
                    style={{ top: top - RAIL_LABEL_ROOM }}
                  >
                    {entry.label}
                  </span>
                )}
                <span
                  {...(entry.kind === 'month'
                    ? { 'data-rail-month': entry.id }
                    : entry.kind === 'bar'
                      ? { 'data-rail-bar': entry.id }
                      : { 'data-turn-tick': entry.id })}
                  data-on-screen={onScreen || undefined}
                  className={`absolute left-1/2 -translate-x-1/2 transition-[width,background-color] duration-75 ${size} ${tone}`}
                  style={{ top }}
                >
                  {entry.kind === 'month' && (
                    <span className="absolute inset-x-1 top-[5px] h-0.5 rounded-[1px] bg-bg opacity-70" />
                  )}
                </span>
              </Fragment>
            )
          })}
        </div>
      )}
      {shown && hoveredEntry && (
        <RailCard
          entry={hoveredEntry}
          count={entries.filter(({ kind }) => kind === 'tick').length}
          cardTop={RAIL_PAD + slots[hoveredAt].top}
          railHeight={view.height}
        />
      )}
    </div>
  )
}

function RailCard({
  entry,
  count,
  cardTop,
  railHeight
}: {
  entry: RailEntry
  count: number
  cardTop: number
  railHeight: number
}): React.JSX.Element {
  const now = useNow()
  const card = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = card.current
    if (!element) return
    const lowest = railHeight - element.offsetHeight - CARD_MARGIN
    element.style.top = `${Math.max(CARD_MARGIN, Math.min(cardTop - CARD_LIFT, lowest))}px`
    const room = columnPixels(
      window.innerWidth - element.getBoundingClientRect().left,
      element.currentCSSZoom
    )
    element.style.maxWidth = `${Math.max(0, room - CARD_MARGIN)}px`
  }, [cardTop, railHeight, entry])
  return (
    <div
      ref={card}
      data-turn-card
      className="pointer-events-none absolute left-full z-20 ml-2.5 w-80 rounded-[10px] border border-line bg-bg px-3.5 py-3 text-xs text-fg shadow-pop"
    >
      {entry.kind === 'month' ? (
        <MonthCardBody month={entry.month} now={now} />
      ) : entry.kind === 'bar' ? (
        <FoldCardBody fold={entry.fold} open={entry.open === true} now={now} />
      ) : (
        <TurnCardBody turn={entry.turn} index={entry.place} count={count} now={now} />
      )}
    </div>
  )
}

function MonthCardBody({ month, now }: { month: MonthDigest; now: Date }): React.JSX.Element {
  const summary = foldSummary(month)
  return (
    <>
      <p className="truncate text-muted">
        {[
          monthName(month.month, now),
          plural('chat.fold.days', month.days),
          ...(month.events > 0 ? [plural('chat.fold.events', month.events)] : []),
          ...(month.messages > 0 ? [plural('chat.fold.messages', month.messages)] : [])
        ].join(' · ')}
      </p>
      {summary && <p className="mt-1 font-medium">{summary}</p>}
      {month.busiest && (
        <p className="mt-1">
          {t('chat.fold.busiest', {
            day: dayName(month.busiest.day, now),
            count: month.busiest.merged
          })}
        </p>
      )}
      <p className="num mt-2 border-t border-line pt-1.5 text-[11px] text-muted">
        {dayRange(month.from, month.to, now)}
      </p>
    </>
  )
}

function FoldCardBody({
  fold,
  open,
  now
}: {
  fold: FoldMarker
  open: boolean
  now: Date
}): React.JSX.Element {
  const summary = foldSummary(fold)
  return (
    <>
      <p className="truncate text-muted">{fold.label}</p>
      {summary && <p className="mt-1 font-medium">{summary}</p>}
      {fold.first && <p className="mt-1 line-clamp-2 [overflow-wrap:anywhere]">{fold.first}</p>}
      {fold.last && fold.last !== fold.first && (
        <p className="mt-1.5 line-clamp-2 text-muted [overflow-wrap:anywhere]">{fold.last}</p>
      )}
      {open && <p className="mt-1.5 text-muted">{t('chat.fold.clickToFold')}</p>}
      {fold.from && fold.to && (
        <p className="num mt-2 border-t border-line pt-1.5 text-[11px] text-muted">
          {t('chat.fold.range', {
            from: messageTimeLabel(fold.from, now),
            to: messageTimeLabel(fold.to, now)
          })}
        </p>
      )}
    </>
  )
}

function TurnCardBody({
  turn,
  index,
  count,
  now
}: {
  turn: ChatTurn
  index: number
  count: number
  now: Date
}): React.JSX.Element {
  return (
    <>
      {turn.sender && (
        <p className="mb-1 truncate text-muted">{t('chat.railSender', { sender: turn.sender })}</p>
      )}
      <p className="line-clamp-2 [overflow-wrap:anywhere]">{turn.text}</p>
      {turn.answer && (
        <p className="mt-1.5 line-clamp-3 text-muted [overflow-wrap:anywhere]">{turn.answer}</p>
      )}
      <p className="num mt-2 border-t border-line pt-1.5 text-[11px] text-muted">
        {turn.at && (
          <>
            <time dateTime={turn.at}>{messageTimeLabel(turn.at, now)}</time>
            {' · '}
          </>
        )}
        {t('chat.railPlace', { index: index + 1, count })}
      </p>
    </>
  )
}
