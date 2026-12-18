import { shortcutTooltip } from '../shortcut-tooltip'
import { useEffect, useState } from 'react'
import {
  SHORTCUT_ACTIONS,
  SPACE_SHORTCUTS,
  defaultShortcuts,
  spaceShortcut,
  shortcutConflict,
  shortcutFromKey,
  shortcutLabel,
  type ShortcutAction,
  type Shortcuts,
  keepsShiftReserved,
  typesCharacter
} from '../../../shared/shortcuts'
import { sidebarItems } from '../../../shared/sidebar-order'
import type { AppState } from '../../../shared/types'
import { currentPlatform } from '../platform'
import { run } from '../store'
import { t, type StringKey } from '../strings/t'
import { Page } from './Page'

const ACTION_LABELS: Partial<Record<ShortcutAction, StringKey>> = {
  chatTextIncrease: 'shortcuts.chatTextIncrease',
  chatTextDecrease: 'shortcuts.chatTextDecrease',
  chatTextReset: 'shortcuts.chatTextReset',
  board: 'shortcuts.board',
  palette: 'shortcuts.palette',
  find: 'shortcuts.find',
  sidebar: 'shortcuts.sidebar',
  background: 'shortcuts.background',
  back: 'shortcuts.back',
  sessionSwitch: 'shortcuts.sessionSwitch'
}

export function ShortcutsSettings({ state }: { state: AppState }): React.JSX.Element {
  const [recording, setRecording] = useState<ShortcutAction | null>(null)
  const [warning, setWarning] = useState<string | null>(null)
  useEffect(() => {
    if (!recording) return
    run(window.moly.setShortcutRecording(true))
    return () => run(window.moly.setShortcutRecording(false))
  }, [recording])
  const platform = currentPlatform()
  const bindings = state.settings.shortcuts
  const spaces = sidebarItems(state.spaces)
  const labelFor = (action: ShortcutAction): string => {
    const index = SPACE_SHORTCUTS.findIndex((key) => key === action)
    const stringKey = ACTION_LABELS[action]
    return stringKey
      ? t(stringKey)
      : (spaces[index]?.name ?? t('shortcuts.space', { number: index + 1 }))
  }
  const stopRecording = (): void => {
    setRecording(null)
    setWarning(null)
  }
  const save = (shortcuts: Shortcuts): void => {
    stopRecording()
    run(window.moly.updateSettings({ shortcuts }))
  }
  return (
    <Page title={t('shortcuts.title')}>
      <p className="mb-4 text-muted">{t('shortcuts.help')}</p>
      {warning && <p role="alert">{warning}</p>}
      <div className="w-full">
        {SHORTCUT_ACTIONS.map((action) => {
          const index = SPACE_SHORTCUTS.findIndex((key) => key === action)
          if (index >= spaces.length) return null
          const binding =
            index >= 0 ? (spaceShortcut(bindings, index) ?? bindings[action]) : bindings[action]
          const label = labelFor(action)
          return (
            <div
              key={action}
              className="flex min-h-10 items-center justify-between gap-3 border-b border-line"
            >
              <span>{label}</span>
              <button
                type="button"
                className="btn"
                aria-label={shortcutTooltip(label, binding)}
                aria-pressed={recording === action}
                onClick={() => {
                  setRecording(action)
                  setWarning(null)
                }}
                onBlur={stopRecording}
                onKeyDown={(event) => {
                  if (recording !== action) return
                  event.preventDefault()
                  event.stopPropagation()
                  if (event.key === 'Escape') {
                    stopRecording()
                    return
                  }
                  if (['Meta', 'Control', 'Alt', 'Shift'].includes(event.key)) return
                  if (typesCharacter(event, platform)) {
                    setWarning(t('shortcuts.typesText'))
                    return
                  }
                  const binding = shortcutFromKey(event, platform)
                  if (!binding) {
                    setWarning(t('shortcuts.invalid'))
                    return
                  }
                  if (!keepsShiftReserved(action, binding)) {
                    setWarning(t('shortcuts.sessionSwitchShift'))
                    return
                  }
                  const owner = shortcutConflict(bindings, action, binding, spaces.length, platform)
                  if (owner) {
                    setWarning(
                      t('shortcuts.conflict', {
                        owner: owner === 'nativeMenu' ? t('shortcuts.nativeMenu') : labelFor(owner)
                      })
                    )
                    return
                  }
                  const shortcuts = { ...bindings, [action]: binding }
                  for (const hidden of SPACE_SHORTCUTS.slice(spaces.length)) {
                    if (bindings[hidden] === binding) shortcuts[hidden] = bindings[action]
                  }
                  save(shortcuts)
                }}
              >
                {recording === action ? t('shortcuts.recording') : shortcutLabel(binding, platform)}
              </button>
            </div>
          )
        })}
      </div>
      <button type="button" className="btn mt-4" onClick={() => save(defaultShortcuts(platform))}>
        {t('shortcuts.reset')}
      </button>
    </Page>
  )
}
