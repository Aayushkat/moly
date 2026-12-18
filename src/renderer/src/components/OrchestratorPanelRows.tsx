import { useState, type ReactNode } from 'react'
import type { GlyphState } from '../glyphs'
import type { GoalBar } from '../orchestrator-task-view'
import { t } from '../strings/t'
import { Disclosure } from './Disclosure'
import { StatusGlyph } from './StatusGlyph'

// The pieces the Tasks panel lays its rows out with.
export function Section({
  title,
  count,
  aside,
  children
}: {
  title: string
  count: number
  aside?: ReactNode
  children: ReactNode
}): React.JSX.Element {
  return (
    <section className="pt-1">
      <h3 className="mx-1 mt-3 mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-muted">
        {title}
        <span className="num font-medium text-faint">{count}</span>
        {aside && <span className="ml-auto font-normal">{aside}</span>}
      </h3>
      <ul aria-label={title} className="grid gap-0.5">
        {children}
      </ul>
    </section>
  )
}

// A folded section; once open it shows its note and, at its right, aside.
export function Fold({
  title,
  count,
  note,
  badge = false,
  aside,
  children
}: {
  title: string
  count: number
  note?: string
  badge?: boolean
  aside: ReactNode
  children: ReactNode
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <div className="border-t border-line py-1">
      <Disclosure
        label={
          badge ? (
            <>
              {title} <span className="badge">{count}</span>
            </>
          ) : (
            t('orchestrator.section.folded', { title, count })
          )
        }
        expanded={open}
        onExpandedChange={setOpen}
        action={open && <span className="ml-auto">{aside}</span>}
      >
        {note && <p className="px-1 text-xs text-muted">{note}</p>}
        <ul aria-label={title} className="grid gap-0.5">
          {children}
        </ul>
      </Disclosure>
    </div>
  )
}

export function RowHead({
  glyph,
  title,
  actions,
  children
}: {
  glyph: GlyphState
  title: ReactNode
  actions?: ReactNode
  children: ReactNode
}): React.JSX.Element {
  return (
    <div className="group relative grid min-h-8 grid-cols-[14px_minmax(0,1fr)_auto] items-start gap-x-2.5 py-1.5 text-[13px]">
      <span className="pt-0.5">
        <StatusGlyph state={glyph} />
      </span>
      <div className="grid min-w-0">
        {title}
        {children}
      </div>
      {actions && <span className="flex items-center gap-2.5 self-center">{actions}</span>}
    </div>
  )
}

export function RowLine({
  taskKey,
  children
}: {
  taskKey: string | null
  children: ReactNode
}): React.JSX.Element {
  return (
    <p className="truncate text-xs text-muted">
      {taskKey && <span className="num mr-1.5 text-[11px] text-faint">{taskKey}</span>}
      {children}
    </p>
  )
}

const BAR_COLORS: Record<GoalBar, string> = {
  done: 'bg-st-done',
  running: 'bg-st-run',
  pending: 'bg-faint'
}

export function GoalBars({ bars }: { bars: GoalBar[] }): React.JSX.Element {
  return (
    <span aria-hidden="true" className="flex shrink-0 gap-[3px]">
      {bars.map((bar, index) => (
        <i key={index} data-bar={bar} className={`h-[3px] w-[9px] rounded-sm ${BAR_COLORS[bar]}`} />
      ))}
    </span>
  )
}

// An inline second question before something that cannot be undone; Keep has the focus.
export function ConfirmAsk({
  ask,
  confirm,
  onConfirm,
  onKeep
}: {
  ask: string
  confirm: string
  onConfirm: () => void
  onKeep: () => void
}): React.JSX.Element {
  return (
    <span
      role="group"
      aria-label={ask}
      className="relative flex items-center gap-2 text-xs"
      onKeyDown={(event) => {
        if (event.key === 'Escape') onKeep()
      }}
    >
      {ask}
      <button type="button" className="link text-st-error" onClick={onConfirm}>
        {confirm}
      </button>
      <button type="button" autoFocus className="link" onClick={onKeep}>
        {t('orchestrator.section.keep')}
      </button>
    </span>
  )
}

export function UrgentDot(): React.JSX.Element {
  return (
    <span
      role="img"
      aria-label={t('orchestrator.goal.urgent')}
      title={t('orchestrator.goal.urgent')}
      className="size-1.5 shrink-0 rounded-full bg-st-error"
    />
  )
}
