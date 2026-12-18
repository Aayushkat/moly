import { useCallback, useEffect, useState } from 'react'
import {
  modifiersHeld,
  defaultShortcuts,
  sessionSwitchStep,
  shortcutFromKey
} from '../../shared/shortcuts'
import { switcherOrder } from '../../shared/selection'
import { dialogOpen } from './dom'
import { currentPlatform } from './platform'
import {
  createSessionSwitcher,
  type SwitcherController,
  type SwitcherView
} from './session-switcher'
import { select, useMoly } from './store'

export function useSessionSwitcher(): {
  view: SwitcherView | null
  switcher: SwitcherController
  release: () => void
} {
  const [view, setView] = useState<SwitcherView | null>(null)
  const [switcher] = useState(() => createSessionSwitcher(setView))
  const release = useCallback((): void => {
    const id = switcher.release()
    const { state, selectedSpaceId, viewedSessions, selectedSessionId } = useMoly.getState()
    const open = state && selectedSpaceId && switcherOrder(state, viewedSessions, selectedSpaceId)
    if (id && id !== selectedSessionId && open && open.includes(id)) select(id)
  }, [switcher])

  useEffect(() => {
    const binding = (): string =>
      useMoly.getState().state?.settings.shortcuts.sessionSwitch ??
      defaultShortcuts(currentPlatform()).sessionSwitch
    const press = (step: 1 | -1): void => {
      const { state, viewedSessions, selectedSpaceId, selectedSessionId } = useMoly.getState()
      if (!state || !selectedSpaceId || dialogOpen()) return
      switcher.step(switcherOrder(state, viewedSessions, selectedSpaceId), selectedSessionId, step)
    }
    const swallow = (event: KeyboardEvent): void => {
      event.preventDefault()
      event.stopPropagation()
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing) return
      if (switcher.active() && !modifiersHeld(binding(), event)) release()
      const step = sessionSwitchStep(binding(), shortcutFromKey(event, currentPlatform()))
      if (step) {
        swallow(event)
        if (!event.repeat) press(step)
      } else if (switcher.active()) {
        if (event.key === 'Escape') {
          swallow(event)
          switcher.cancel()
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          swallow(event)
          switcher.move(event.key === 'ArrowDown' ? 1 : -1)
        }
      }
    }
    const onKeyUp = (event: KeyboardEvent): void => {
      if (switcher.active() && !modifiersHeld(binding(), event)) release()
    }
    const onBlur = (): void => switcher.cancel()
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('blur', onBlur)
    const off = window.moly.onEvent((event) => {
      if (event.type === 'session-switch') press(event.step)
      else if (event.type === 'session-switch-end') release()
      else if (event.type === 'preview-escape' || event.type === 'session-switch-cancel')
        switcher.cancel()
    })
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('blur', onBlur)
      off()
      switcher.cancel()
    }
  }, [switcher, release])

  return { view, switcher, release }
}
