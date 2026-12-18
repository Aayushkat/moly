// Page functions, like picker/page/*.ts: self-contained declarations run in the preview's main world.

import type { PreviewScheme, SchemeState } from '../../shared/types'

export type SchemeCounts = Pick<SchemeState, 'rules' | 'crossOrigin'>

export function rewriteMedia(mediaText: string, scheme: PreviewScheme): string {
  return mediaText.replace(
    /\(\s*prefers-color-scheme\s*(?::\s*(light|dark)\s*)?\)/gi,
    (_match, value: string | undefined) =>
      !value || value.toLowerCase() === scheme
        ? '(min-resolution: 0dppx)'
        : '(max-resolution: 0dppx)'
  )
}

export function applyColorScheme(scheme: PreviewScheme | null): SchemeCounts {
  interface Controller {
    set(next: PreviewScheme): SchemeCounts
    restore(): void
  }
  const slotKey = Symbol.for('moly.colorScheme')
  const slots = window as unknown as Record<symbol, Controller | undefined>
  const existing = slots[slotKey]
  if (scheme === null) {
    existing?.restore()
    return { rules: 0, crossOrigin: 0 }
  }
  if (existing) return existing.set(scheme)

  const feature = /prefers-color-scheme/i
  const nativeMatchMedia = window.matchMedia
  const matchesDescriptor = Object.getOwnPropertyDescriptor(MediaQueryList.prototype, 'matches')
  const matchMediaDescriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia')
  if (!matchesDescriptor?.get || !matchMediaDescriptor)
    throw new Error('matchMedia is not overridable')
  const nativeMatches = matchesDescriptor.get
  const mediaGetter = Object.getOwnPropertyDescriptor(MediaQueryList.prototype, 'media')?.get
  const wrapped = (
    [
      [CSSStyleSheet.prototype, 'insertRule'],
      [CSSGroupingRule.prototype, 'insertRule'],
      [CSSStyleSheet.prototype, 'replace'],
      [CSSStyleSheet.prototype, 'replaceSync']
    ] as const
  ).map(([target, name]) => [target, name, Object.getOwnPropertyDescriptor(target, name)] as const)
  const root = document.documentElement
  const priorScheme = {
    value: root.style.getPropertyValue('color-scheme'),
    priority: root.style.getPropertyPriority('color-scheme')
  }

  let current: PreviewScheme = scheme
  let active = true
  const counts: SchemeCounts = { rules: 0, crossOrigin: 0 }
  const lists = new Map<MediaList, string>()
  const attributes = new Map<Element, string>()
  const written = new WeakMap<Element, string>()
  // A scheme query's list is a stand-in; its backing native list runs the rewritten query, so a
  // resize that crosses another feature of the query still notifies. The registry holds each
  // backing until its stand-in is collected.
  interface Backing {
    wrapper: WeakRef<MediaQueryList>
    query: string
    list: MediaQueryList | null
    last: boolean
    forward: () => void
  }
  const backings = new Set<Backing>()
  const unbind = (backing: Backing): void => {
    backing.list?.removeEventListener('change', backing.forward)
    backings.delete(backing)
  }
  const collected = new FinalizationRegistry(unbind)

  const evaluate = (query: string): boolean =>
    nativeMatchMedia.call(
      window,
      active && feature.test(query) ? rewriteMedia(query, current) : query
    ).matches

  const rewriteList = (list: MediaList): void => {
    const saved = lists.get(list)
    if (
      saved !== undefined &&
      list.mediaText !== rewriteMedia(saved, 'light') &&
      list.mediaText !== rewriteMedia(saved, 'dark')
    )
      lists.delete(list)
    const original = lists.get(list) ?? list.mediaText
    if (!feature.test(original)) return
    lists.set(list, original)
    const next = rewriteMedia(original, current)
    if (list.mediaText !== next) list.mediaText = next
    counts.rules++
  }
  const rewriteAttribute = (element: Element): void => {
    const value = element.getAttribute('media')
    if (value === null) {
      attributes.delete(element)
      return
    }
    const original = value === written.get(element) ? (attributes.get(element) ?? value) : value
    if (!feature.test(original)) {
      attributes.delete(element)
      return
    }
    attributes.set(element, original)
    const next = rewriteMedia(original, current)
    if (next === value) return
    written.set(element, next)
    element.setAttribute('media', next)
    counts.rules++
  }
  const walk = (rules: CSSRuleList): void => {
    for (const rule of Array.from(rules)) {
      if ('media' in rule) rewriteList((rule as CSSMediaRule).media)
      if (rule instanceof CSSImportRule && rule.styleSheet) rewriteSheet(rule.styleSheet)
      if ('cssRules' in rule) walk((rule as CSSGroupingRule).cssRules)
    }
  }
  const rewriteSheet = (sheet: CSSStyleSheet | null): void => {
    if (!sheet) return
    if (!sheet.ownerNode) rewriteList(sheet.media)
    let rules: CSSRuleList
    try {
      rules = sheet.cssRules
    } catch {
      counts.crossOrigin++
      return
    }
    walk(rules)
  }
  const rewriteElement = (element: Element): void => {
    if (element.matches('link, style, picture source')) rewriteAttribute(element)
    if (element instanceof HTMLStyleElement || element instanceof HTMLLinkElement)
      rewriteSheet(element.sheet)
  }
  const rewriteAll = (): void => {
    for (const element of Array.from(document.querySelectorAll('link, style, picture source')))
      rewriteAttribute(element)
    for (const sheet of Array.from(document.styleSheets)) rewriteSheet(sheet)
    for (const sheet of document.adoptedStyleSheets) rewriteSheet(sheet)
  }

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      const owner =
        mutation.target instanceof Element ? mutation.target : mutation.target.parentElement
      if (mutation.type === 'attributes' && owner) rewriteElement(owner)
      else if (owner instanceof HTMLStyleElement) rewriteSheet(owner.sheet)
      for (const node of Array.from(mutation.addedNodes))
        if (node instanceof Element) {
          rewriteElement(node)
          for (const inner of Array.from(node.querySelectorAll('link, style, picture source')))
            rewriteElement(inner)
        }
    }
  })
  const onLoad = (event: Event): void => {
    if (event.target instanceof HTMLLinkElement) rewriteSheet(event.target.sheet)
  }

  const wrap = (
    target: object,
    name: string,
    original: PropertyDescriptor | undefined,
    after: (self: CSSStyleSheet | CSSGroupingRule) => void
  ): void => {
    const nativeFunction = original?.value as ((...args: unknown[]) => unknown) | undefined
    if (!nativeFunction) return
    Object.defineProperty(target, name, {
      ...original,
      value: function (this: CSSStyleSheet | CSSGroupingRule, ...args: unknown[]): unknown {
        const result = nativeFunction.apply(this, args)
        if (result instanceof Promise) return result.then((value) => (after(this), value))
        after(this)
        return result
      }
    })
  }
  const rewriteOwner = (self: CSSStyleSheet | CSSGroupingRule): void => {
    if (self instanceof CSSStyleSheet) rewriteSheet(self)
    else walk(self.cssRules)
  }
  for (const [target, name, original] of wrapped) wrap(target, name, original, rewriteOwner)

  Object.defineProperty(MediaQueryList.prototype, 'matches', {
    ...matchesDescriptor,
    get(this: MediaQueryList): boolean {
      const query = mediaGetter ? mediaGetter.call(this) : ''
      return feature.test(query) ? evaluate(query) : nativeMatches.call(this)
    }
  })
  Object.defineProperty(window, 'matchMedia', {
    ...matchMediaDescriptor,
    value: function matchMedia(query: string): MediaQueryList {
      const text = String(query)
      if (!feature.test(text)) return nativeMatchMedia.call(window, text)
      const list = nativeMatchMedia.call(window, 'all')
      const media = nativeMatchMedia.call(window, text).media
      Object.defineProperty(list, 'matches', { get: () => evaluate(text), configurable: true })
      Object.defineProperty(list, 'media', { get: () => media, configurable: true })
      const backing: Backing = {
        wrapper: new WeakRef(list),
        query: text,
        list: null,
        last: evaluate(text),
        forward: () => notify(backing)
      }
      bind(backing)
      backings.add(backing)
      collected.register(list, backing)
      return list
    }
  })

  const bind = (backing: Backing): void => {
    backing.list?.removeEventListener('change', backing.forward)
    backing.list = nativeMatchMedia.call(
      window,
      active ? rewriteMedia(backing.query, current) : backing.query
    )
    backing.list.addEventListener('change', backing.forward)
  }
  const notify = (backing: Backing): void => {
    const list = backing.wrapper.deref()
    if (!list) return
    const matches = evaluate(backing.query)
    if (matches === backing.last) return
    backing.last = matches
    list.dispatchEvent(new MediaQueryListEvent('change', { matches, media: list.media }))
  }
  const announce = (): void => {
    for (const backing of backings) {
      bind(backing)
      notify(backing)
    }
  }
  const paint = (): void => {
    root.style.setProperty('color-scheme', current, 'important')
  }

  const controller: Controller = {
    set(next) {
      current = next
      Object.assign(counts, { rules: 0, crossOrigin: 0 })
      paint()
      rewriteAll()
      announce()
      return { ...counts }
    },
    restore() {
      observer.disconnect()
      document.removeEventListener('load', onLoad, true)
      for (const [list, original] of lists) list.mediaText = original
      for (const [element, original] of attributes) element.setAttribute('media', original)
      if (priorScheme.value)
        root.style.setProperty('color-scheme', priorScheme.value, priorScheme.priority)
      else root.style.removeProperty('color-scheme')
      for (const [target, name, original] of wrapped)
        if (original) Object.defineProperty(target, name, original)
      Object.defineProperty(MediaQueryList.prototype, 'matches', matchesDescriptor)
      Object.defineProperty(window, 'matchMedia', matchMediaDescriptor)
      active = false
      lists.clear()
      attributes.clear()
      delete slots[slotKey]
      announce()
      backings.clear()
    }
  }
  slots[slotKey] = controller
  observer.observe(document, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['media']
  })
  document.addEventListener('load', onLoad, true)
  return controller.set(scheme)
}
