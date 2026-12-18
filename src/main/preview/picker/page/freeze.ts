// Page functions, like describe.ts: self-contained declarations run in the preview's main world.
import type { FreezeReport } from '../../../../shared/frontend-mode'

export interface Freezer {
  report: FreezeReport
  undo(): void
  // Resolves true when the page changed on its own within `ms`, which a freeze cannot stop; changes
  // to `overlay` are the picker's own.
  timerDriven(ms: number, overlay: Element): Promise<boolean>
}

// ":hover" outside strings, attribute values and escapes becomes the attribute freeze sets on the
// hovered chain; null when the selector has nothing to replace.
export function hoverSelector(selectorText: string): string | null {
  const hover = ':hover'
  let result = ''
  let quote = ''
  let brackets = 0
  let replaced = false
  for (let index = 0; index < selectorText.length; index++) {
    const char = selectorText[index]
    if (char === '\\') {
      result += char + (selectorText[index + 1] ?? '')
      index++
      continue
    }
    if (quote) {
      if (char === quote) quote = ''
    } else if (char === '"' || char === "'") quote = char
    else if (char === '[') brackets++
    else if (char === ']') brackets = Math.max(0, brackets - 1)
    else if (
      brackets === 0 &&
      selectorText.startsWith(hover, index) &&
      !/[\w-]/.test(selectorText[index + hover.length] ?? '')
    ) {
      result += '[data-moly-hover]'
      index += hover.length - 1
      replaced = true
      continue
    }
    result += char
  }
  return replaced ? result : null
}

export function startFreeze(): Freezer {
  const swallowed = [
    'pointerover',
    'pointerout',
    'pointerenter',
    'pointerleave',
    'mouseover',
    'mouseout',
    'mouseenter',
    'mouseleave',
    'focusout',
    'blur'
  ]
  const report: FreezeReport = { animations: 0, videos: 0, hoverRules: 0, skipped: [] }
  const undoers: (() => void)[] = []

  const running = document.getAnimations().filter(({ playState }) => playState === 'running')
  for (const animation of running) animation.pause()
  report.animations = running.length
  undoers.push(() => running.forEach((animation) => animation.play()))

  const videos = Array.from(document.querySelectorAll('video')).filter(({ paused }) => !paused)
  for (const video of videos) video.pause()
  report.videos = videos.length
  undoers.push(() => videos.forEach((video) => void video.play().catch(() => undefined)))

  const hovered = Array.from(document.querySelectorAll(':hover'))
  for (const element of hovered) element.setAttribute('data-moly-hover', '')
  undoers.push(() => hovered.forEach((element) => element.removeAttribute('data-moly-hover')))

  const inserted: { list: CSSStyleSheet | CSSGroupingRule; rule: CSSRule }[] = []
  let crossOrigin = 0
  let unparsable = 0
  const cloneHoverRules = (list: CSSStyleSheet | CSSGroupingRule): void => {
    for (const rule of Array.from(list.cssRules)) {
      if (rule instanceof CSSStyleRule) {
        const selector = hoverSelector(rule.selectorText)
        if (selector && rule.cssText.startsWith(rule.selectorText)) {
          try {
            const at = list.insertRule(
              selector + rule.cssText.slice(rule.selectorText.length),
              Array.prototype.indexOf.call(list.cssRules, rule) + 1
            )
            inserted.push({ list, rule: list.cssRules[at] })
            report.hoverRules++
          } catch {
            unparsable++
          }
        }
      }
      if (rule instanceof CSSImportRule) readSheet(rule.styleSheet)
      else if ('cssRules' in rule) cloneHoverRules(rule as CSSGroupingRule)
    }
  }
  const readSheet = (sheet: CSSStyleSheet | null): void => {
    if (!sheet) return
    try {
      void sheet.cssRules
    } catch {
      crossOrigin++
      return
    }
    cloneHoverRules(sheet)
  }
  for (const sheet of Array.from(document.styleSheets)) readSheet(sheet)
  for (const sheet of document.adoptedStyleSheets) readSheet(sheet)
  undoers.push(() => {
    for (const { list, rule } of inserted.reverse()) {
      const index = Array.prototype.indexOf.call(list.cssRules, rule)
      if (index >= 0) list.deleteRule(index)
    }
  })

  const style = document.createElement('style')
  style.textContent =
    '*,*::before,*::after{animation-play-state:paused!important;transition:none!important}'
  ;(document.head ?? document.documentElement).appendChild(style)
  undoers.push(() => style.remove())

  const frame = window.requestAnimationFrame
  const cancelFrame = window.cancelAnimationFrame
  const held = new Map<number, FrameRequestCallback>()
  let nextHeld = -1
  window.requestAnimationFrame = (callback) => {
    held.set(nextHeld, callback)
    return nextHeld--
  }
  const cancelHeld = (id: number): void => {
    if (!held.delete(id)) cancelFrame.call(window, id)
  }
  window.cancelAnimationFrame = cancelHeld
  // Held ids are negative, so they never clash with native ids: the page can still cancel them until
  // the one native frame that runs them. A freeze started before that frame keeps its own cancel.
  undoers.push(() => {
    window.requestAnimationFrame = frame
    const restoreCancel = (): void => {
      if (window.cancelAnimationFrame === cancelHeld) window.cancelAnimationFrame = cancelFrame
    }
    if (held.size === 0) {
      restoreCancel()
      return
    }
    frame.call(window, (time) => {
      restoreCancel()
      const callbacks = [...held.values()]
      held.clear()
      for (const callback of callbacks) callback(time)
    })
  })

  // The newest swallowed event of each type per target is replayed on unfreeze, so a menu that
  // should have closed meanwhile closes.
  const latest = new Map<EventTarget, Map<string, Event>>()
  const swallow = (event: Event): void => {
    event.stopImmediatePropagation()
    if (!event.target) return
    const byType = latest.get(event.target) ?? new Map<string, Event>()
    byType.set(event.type, event)
    latest.set(event.target, byType)
  }
  for (const type of swallowed) window.addEventListener(type, swallow, true)
  undoers.push(() => {
    for (const type of swallowed) window.removeEventListener(type, swallow, true)
    const replay = Array.from(latest.values())
      .flatMap((byType) => Array.from(byType.values()))
      .filter(
        ({ target, type }) =>
          target instanceof Node &&
          target.isConnected &&
          !((type === 'blur' || type === 'focusout') && target === document.activeElement)
      )
      .sort((a, b) => a.timeStamp - b.timeStamp)
    for (const event of replay)
      event.target?.dispatchEvent(Reflect.construct(event.constructor, [event.type, event]))
  })

  const iframes = document.querySelectorAll('iframe').length
  if (crossOrigin > 0) report.skipped.push({ kind: 'cross-origin-stylesheet', count: crossOrigin })
  if (iframes > 0) report.skipped.push({ kind: 'iframe', count: iframes })
  if (unparsable > 0) report.skipped.push({ kind: 'hover-rule', count: unparsable })

  return {
    report,
    undo: () => {
      for (const undo of undoers.reverse()) undo()
    },
    timerDriven: (ms, overlay) =>
      new Promise((resolve) => {
        const observer = new MutationObserver((records) => {
          if (records.every(({ target }) => target === overlay)) return
          clearTimeout(timer)
          observer.disconnect()
          resolve(true)
        })
        const timer = setTimeout(() => {
          observer.disconnect()
          resolve(false)
        }, ms)
        observer.observe(document.documentElement, {
          attributes: true,
          childList: true,
          characterData: true,
          subtree: true
        })
      })
  }
}

export const FREEZE_FUNCTIONS = [hoverSelector, startFreeze] as const
