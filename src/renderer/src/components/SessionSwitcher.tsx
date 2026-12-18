import { sessionGlyph, sessionGlyphLabel } from '../glyphs'
import { agentName, ageLabel } from '../format'
import { useBoardModel, useNow } from '../hooks'
import type { SwitcherController, SwitcherView } from '../session-switcher'
import { sessionSwitchBack, shortcutLabel } from '../../../shared/shortcuts'
import { currentPlatform } from '../platform'
import type { AppState } from '../../../shared/types'
import { useMoly } from '../store'
import { t } from '../strings/t'
import { StatusGlyph } from './StatusGlyph'

export function SessionSwitcher({
  state,
  view,
  switcher,
  release
}: {
  state: AppState
  view: SwitcherView
  switcher: SwitcherController
  release: () => void
}): React.JSX.Element {
  const board = useBoardModel(
    state,
    useMoly((store) => store.lastLine)
  )
  const now = useNow()
  const binding = state.settings.shortcuts.sessionSwitch
  const platform = currentPlatform()
  const cardsById = new Map(
    board.lanes.flatMap((lane) => lane.cards.map((card) => [card.sessionId, { card, lane }]))
  )
  const rows = view.ids.flatMap((id, index) => {
    const entry = cardsById.get(id)
    return entry ? [{ id, index, ...entry }] : []
  })
  return (
    <div
      data-session-switcher
      className="fixed inset-0 z-50 grid place-items-center bg-scrim"
      onMouseDown={() => switcher.cancel()}
    >
      <div
        className="w-[440px] max-w-[calc(100vw-32px)] rounded-[12px] bg-bg p-1.5 text-fg shadow-pop"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex justify-between px-2 pt-1 pb-1.5 text-[11px] text-muted">
          <span>{t('switcher.title')}</span>
          <span>{rows.length}</span>
        </div>
        <ul role="listbox" aria-label={t('switcher.title')} className="max-h-[60vh] overflow-auto">
          {rows.map(({ id, index, card, lane }) => {
            const branch = state.tasks.find((task) => task.id === lane.taskId)?.branch
            return (
              <li
                key={id}
                role="option"
                aria-selected={index === view.index}
                ref={(node) => {
                  if (index === view.index) node?.scrollIntoView({ block: 'nearest' })
                }}
                onMouseMove={() => switcher.point(index)}
                onClick={() => {
                  switcher.point(index)
                  release()
                }}
                className={`grid cursor-default grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-x-2 rounded-[7px] px-2 py-1.5 ${index === view.index ? 'bg-sel' : ''}`}
              >
                <span className="grid place-items-center">
                  <StatusGlyph state={sessionGlyph(card)} label={sessionGlyphLabel(card)} />
                </span>
                <span className="min-w-0">
                  <span className="block truncate font-medium">{card.name}</span>
                  <span
                    className={`block truncate text-[11px] ${card.needsYou ? 'text-st-wait-ink' : 'text-muted'}`}
                  >
                    {[agentName(card.agent), branch, card.lastLine].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span className="num text-[10.5px] text-muted">
                  {ageLabel(card.lastActiveAt, now)}
                </span>
              </li>
            )
          })}
        </ul>
        <div className="mt-1 flex gap-3 border-t border-line px-2 pt-1.5 pb-0.5 text-[10.5px] text-muted">
          <span>
            <kbd>{shortcutLabel(binding, platform)}</kbd> {t('switcher.next')}
          </span>
          <span>
            <kbd>{shortcutLabel(sessionSwitchBack(binding), platform)}</kbd> {t('switcher.back')}
          </span>
          <span>{t('switcher.open')}</span>
          <span>
            <kbd>{t('shortcuts.keys.escape')}</kbd> {t('switcher.cancel')}
          </span>
        </div>
      </div>
    </div>
  )
}
