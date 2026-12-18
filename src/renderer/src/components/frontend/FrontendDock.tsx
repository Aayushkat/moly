import { Fragment, useEffect, useState } from 'react'
import {
  ArrowUp,
  FileText,
  MousePointer2,
  MoveUpRight,
  Snowflake,
  Square,
  type LucideIcon
} from 'lucide-react'
import type { Inspector as InspectorData } from '../../../../shared/direct-edit'
import { type PickerMode, type FreezeSkip, type PinsState } from '../../../../shared/frontend-mode'
import { frontendStatus } from '../../frontend-status'
import { run, sendPins, useMoly } from '../../store'
import { plural, t } from '../../strings/t'
import { ModelPicker } from '../ModelPicker'
import { StatusGlyph } from '../StatusGlyph'
import { Inspector } from './Inspector'
import { PinRow } from './PinRow'
import { Replies } from './Replies'

const SKIP_KEYS = {
  'cross-origin-stylesheet': 'crossOriginStylesheet',
  iframe: 'iframe',
  'hover-rule': 'hoverRule'
} as const

function skipLabel(skip: FreezeSkip): string {
  if (skip.kind === 'timer-driven-animation') return t('frontend.skip.timerDrivenAnimation')
  return plural(`frontend.skip.${SKIP_KEYS[skip.kind]}`, skip.count)
}

const TOOLS: readonly [PickerMode, LucideIcon, 'select' | 'drawArrow' | 'drawOutline'][] = [
  ['element', MousePointer2, 'select'],
  ['draw-arrow', MoveUpRight, 'drawArrow'],
  ['draw-outline', Square, 'drawOutline']
]

const NO_OPTIONS: never[] = []

function SendBar({
  pins,
  act
}: {
  pins: PinsState
  act: (action: Promise<unknown>) => void
}): React.JSX.Element | null {
  const sending = useMoly((store) => store.sendingPins[pins.sessionId] === true)
  const state = useMoly((store) => store.state)
  const session = state?.sessions.find(({ id }) => id === pins.sessionId) ?? null
  const options = useMoly((store) => (session && store.options[session.id]) || NO_OPTIONS)
  const pinned = pins.pins.length > 0
  if (!pinned && !session) return null
  const status = state && session && frontendStatus(state, session)
  return (
    <div
      className={`flex min-h-9 flex-none items-center gap-1.5 border-t border-line py-1 pr-2.5 ${session ? 'pl-0.5' : 'pl-2.5'}`}
    >
      {session && (
        <ModelPicker
          sessionId={session.id}
          agent={session.agent}
          options={options}
          modelName={session.modelName}
          effortName={session.effortName}
        />
      )}
      <p role="status" className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted">
        {status && (
          <>
            <StatusGlyph state={status.glyph} />
            <span className="truncate">
              {status.parts.map((part, index) => (
                <Fragment key={part}>
                  {index > 0 && <span className="sep">{'·'}</span>}
                  {part}
                </Fragment>
              ))}
            </span>
          </>
        )}
      </p>
      <button
        type="button"
        className="btn"
        disabled={sending || !pinned}
        onClick={() => act(sendPins(pins.sessionId))}
      >
        <ArrowUp className="lucide size-3.5" />
        {sending ? t('frontend.sending') : t('frontend.send')}
      </button>
    </div>
  )
}

export function FrontendDock({
  pins,
  act
}: {
  pins: PinsState
  act: (action: Promise<unknown>) => void
}): React.JSX.Element {
  const selecting = pins.picker === 'element'
  const drawing = pins.picker === 'draw-arrow' || pins.picker === 'draw-outline'
  const receiving = pins.activePinId ?? (drawing ? (pins.pins.at(-1)?.id ?? null) : null)
  const tool = (mode: PickerMode): Promise<unknown> =>
    window.moly.setPickerMode(pins.sessionId, pins.picker === mode ? null : mode)
  const [inspector, setInspector] = useState<InspectorData | null>(null)
  const inspected = inspector && pins.pins.find(({ id }) => id === inspector.pinId)
  // A pin that goes away, sent or removed, takes its preview with it.
  useEffect(() => {
    if (inspector && !inspected) run(window.moly.cancelEdit(pins.sessionId))
  }, [inspector, inspected, pins.sessionId])
  const inspect = (pinId: string): Promise<void> =>
    window.moly.inspectPin(pins.sessionId, pinId).then(setInspector)
  // Editing another pin ends this one's preview, as Cancel does.
  const edit = (pinId: string): void =>
    act(
      inspector && inspector.pinId !== pinId
        ? window.moly.cancelEdit(pins.sessionId).then(() => inspect(pinId))
        : inspect(pinId)
    )
  return (
    <section
      aria-label={t('frontend.title')}
      className="flex max-h-[40%] min-h-[96px] flex-none flex-col border-t border-line"
    >
      <div className="flex min-h-9 flex-none flex-wrap items-center gap-1.5 px-2.5 py-1">
        {TOOLS.map(([mode, Icon, label]) => (
          <button
            key={mode}
            type="button"
            className="btn"
            aria-pressed={pins.picker === mode}
            onClick={() => act(tool(mode))}
          >
            <Icon className="lucide size-3.5" />
            {t(`frontend.${label}`)}
          </button>
        ))}
        <button
          type="button"
          className="btn"
          onClick={() => act(window.moly.pinPage(pins.sessionId))}
        >
          <FileText className="lucide size-3.5" />
          {t('frontend.wholePage')}
        </button>
        <button
          type="button"
          className="btn"
          aria-pressed={pins.frozen !== null}
          title={t('frontend.freezeHint')}
          onClick={() => act(window.moly.setFrozen(pins.sessionId, pins.frozen === null))}
        >
          <Snowflake className="lucide size-3.5" />
          {t('frontend.freeze')}
        </button>
        <div className="flex-1" />
        {pins.pins.length > 0 && (
          <button
            type="button"
            className="btn"
            onClick={() => act(window.moly.clearPins(pins.sessionId))}
          >
            {t('frontend.clear')}
          </button>
        )}
      </div>
      {selecting && <p className="px-2.5 pb-1.5 text-xs text-muted">{t('frontend.selectHint')}</p>}
      {drawing && <p className="px-2.5 pb-1.5 text-xs text-muted">{t('frontend.drawHint')}</p>}
      {pins.frozen && pins.frozen.skipped.length > 0 && (
        <p className="px-2.5 pb-1.5 text-xs text-muted">
          {t('frontend.notHeld', { items: pins.frozen.skipped.map(skipLabel).join(', ') })}
        </p>
      )}
      {pins.notice && (
        <p role="status" className="px-2.5 pb-1.5 text-xs text-st-error">
          {pins.notice}
        </p>
      )}
      {pins.pins.length === 0 ? (
        !selecting &&
        !drawing && <p className="px-2.5 pb-2 text-xs text-muted">{t('frontend.empty')}</p>
      ) : (
        <div className="min-h-32 flex-1 overflow-y-auto">
          <ol className="pb-1">
            {pins.pins.map((pin) => (
              <PinRow
                key={pin.id}
                sessionId={pins.sessionId}
                pin={pin}
                active={pins.activePinId === pin.id}
                receiving={receiving === pin.id}
                act={act}
                onEdit={
                  pin.target.kind === 'element' && pin.target.elements.length === 1
                    ? () => edit(pin.id)
                    : null
                }
              />
            ))}
          </ol>
          {inspector && inspected && (
            <Inspector
              key={inspector.pinId}
              sessionId={pins.sessionId}
              pinNumber={inspected.n}
              inspector={inspector}
              act={act}
              inspect={() => inspect(inspector.pinId)}
              onClose={() => setInspector(null)}
            />
          )}
        </div>
      )}
      <Replies sessionId={pins.sessionId} />
      <SendBar pins={pins} act={act} />
    </section>
  )
}
