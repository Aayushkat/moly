import { useEffect, useState } from 'react'
import { LIMIT_HISTORY_DAYS, type AccountLimitHistory } from '../../../shared/types'
import { dayDateTime, errorMessage } from '../format'
import { useNow } from '../hooks'
import {
  FRAME,
  GRID_PERCENTS,
  chartLines,
  dayTicks,
  timeAtX,
  valueAt,
  yOf,
  type ChartLine,
  type LineStyle,
  type MarkerShape
} from '../limit-history-chart'
import { plural, t } from '../strings/t'

const MINUTE_MS = 60_000
const MARKER_R = 3

function Marker({
  shape,
  x,
  y,
  r = MARKER_R
}: {
  shape: MarkerShape
  x: number
  y: number
  r?: number
}): React.JSX.Element {
  const hollow = { fill: 'var(--bg)', stroke: 'currentColor' }
  switch (shape) {
    case 'circle':
      return <circle cx={x} cy={y} r={r} fill="currentColor" stroke="none" />
    case 'square':
      return <rect x={x - r} y={y - r} width={2 * r} height={2 * r} {...hollow} />
    case 'triangle':
      return (
        <path
          d={`M${x} ${y - r - 0.5}L${x + r + 0.5} ${y + r}L${x - r - 0.5} ${y + r}Z`}
          fill="currentColor"
          stroke="none"
        />
      )
    case 'down':
      return (
        <path
          d={`M${x} ${y + r + 0.5}L${x + r + 0.5} ${y - r}L${x - r - 0.5} ${y - r}Z`}
          {...hollow}
        />
      )
    case 'diamond':
      return (
        <path
          d={`M${x} ${y - r - 1}L${x + r + 1} ${y}L${x} ${y + r + 1}L${x - r - 1} ${y}Z`}
          {...hollow}
        />
      )
    case 'cross':
      return (
        <path
          d={`M${x - r} ${y - r}L${x + r} ${y + r}M${x + r} ${y - r}L${x - r} ${y + r}`}
          fill="none"
          stroke="currentColor"
        />
      )
  }
}

function Swatch({ style }: { style: LineStyle }): React.JSX.Element {
  return (
    <svg className="history-swatch" viewBox="0 0 26 10" aria-hidden="true">
      <g className={`ink ${style.faint ? 'faint' : ''}`}>
        <path className="line" d="M0 5H26" strokeDasharray={style.dash || undefined} />
        <Marker shape={style.marker} x={13} y={5} r={2.6} />
      </g>
    </svg>
  )
}

function percentText(value: number | null): string {
  return value === null
    ? t('limits.history.noValue')
    : t('header.percent', { percent: Math.round(value) })
}

// readAt: the account's latest reading time; the history is read again only when it changes.
export function LimitHistoryChart({
  accountId,
  account,
  readAt
}: {
  accountId: string
  account: string
  readAt: string | undefined
}): React.JSX.Element | null {
  const [history, setHistory] = useState<AccountLimitHistory | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [hover, setHover] = useState<{ x: number; at: number } | null>(null)
  const nowS = Math.floor(useNow(MINUTE_MS).getTime() / 1000)
  useEffect(() => {
    let current = true
    window.moly
      .readLimitHistory(accountId)
      .then((next) => {
        if (!current) return
        setHistory(next)
        setFailure(null)
      })
      .catch((error: unknown) => {
        if (current) setFailure(errorMessage(error))
      })
    return () => {
      current = false
    }
  }, [accountId, readAt])
  if (failure)
    return (
      <p className="ml-6 mt-1 text-xs text-st-error">
        {t('limits.history.readFailed', { message: failure })}
      </p>
    )
  if (!history) return null
  const lines = chartLines(history, nowS)
  if (!lines.length)
    return (
      <p className="ml-6 mt-1 text-xs text-muted">
        {plural('limits.history.empty', LIMIT_HISTORY_DAYS)}
      </p>
    )
  const summary = plural('limits.history.summary', LIMIT_HISTORY_DAYS, {
    account,
    lines: lines
      .map((line) =>
        t('limits.history.line', { label: line.label, value: percentText(line.latest) })
      )
      .join(', ')
  })
  return (
    <div className="history-chart relative ml-6 mt-2 max-w-[440px]">
      <svg
        viewBox={`0 0 ${FRAME.width} ${FRAME.height}`}
        role="img"
        aria-label={summary}
        onMouseMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect()
          if (!box.width) return
          const x = ((event.clientX - box.left) / box.width) * FRAME.width
          const at = timeAtX(x, nowS)
          setHover(at === null ? null : { x, at })
        }}
        onMouseLeave={() => setHover(null)}
      >
        <Frame nowS={nowS} />
        {lines.map((line) => (
          <Line key={line.key} line={line} />
        ))}
        {hover && (
          <line
            className="cross"
            x1={hover.x}
            x2={hover.x}
            y1={FRAME.top}
            y2={FRAME.height - FRAME.bottom}
          />
        )}
      </svg>
      <div className="mt-1 flex flex-wrap gap-x-3.5 gap-y-0.5 text-[11px] text-muted">
        {lines.map((line) => (
          <span key={line.key} className="inline-flex items-center gap-1.5">
            <Swatch style={line.style} />
            {line.label}
            <span className="num text-fg-2">{percentText(line.latest)}</span>
          </span>
        ))}
      </div>
      {hover && (
        <div
          className="pointer-events-none absolute top-[-6px] z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md border border-line bg-bg px-2 py-1 text-[11px] leading-[15px] shadow-pop"
          style={{ left: `${Math.min(85, Math.max(15, (hover.x / FRAME.width) * 100))}%` }}
        >
          <div className="num text-muted">
            {dayDateTime(new Date(hover.at * 1000).toISOString())}
          </div>
          {lines.map((line) => (
            <div key={line.key} className="flex items-center gap-1.5">
              <Swatch style={line.style} />
              {line.label}
              <span className="num">{percentText(valueAt(history[line.key], hover.at))}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function Frame({ nowS }: { nowS: number }): React.JSX.Element {
  const right = FRAME.width - FRAME.right
  const bottom = FRAME.height - FRAME.bottom
  return (
    <g aria-hidden="true">
      {GRID_PERCENTS.map((percent) => (
        <g key={percent}>
          <line
            className={percent ? 'grid' : 'base'}
            x1={FRAME.left}
            x2={right}
            y1={yOf(percent)}
            y2={yOf(percent)}
          />
          <text className="axis" x={FRAME.left - 4} y={yOf(percent) + 3} textAnchor="end">
            {t('header.percent', { percent })}
          </text>
        </g>
      ))}
      {dayTicks(nowS).map((x) => (
        <line key={x} className="grid" x1={x} x2={x} y1={bottom} y2={bottom + 2} />
      ))}
      <text className="axis" x={FRAME.left} y={FRAME.height - 2}>
        {plural('limits.history.daysAgo', LIMIT_HISTORY_DAYS)}
      </text>
      <text className="axis" x={(FRAME.left + right) / 2} y={FRAME.height - 2} textAnchor="middle">
        {plural('limits.history.daysAgo', LIMIT_HISTORY_DAYS / 2)}
      </text>
      <text className="axis" x={right} y={FRAME.height - 2} textAnchor="end">
        {t('limits.history.end')}
      </text>
    </g>
  )
}

function Line({ line }: { line: ChartLine }): React.JSX.Element {
  return (
    <g className={`ink ${line.style.faint ? 'faint' : ''}`}>
      <path className="line" d={line.path} strokeDasharray={line.style.dash || undefined} />
      {line.markers.map(({ x, y }, index) => (
        <Marker key={index} shape={line.style.marker} x={x} y={y} />
      ))}
    </g>
  )
}
