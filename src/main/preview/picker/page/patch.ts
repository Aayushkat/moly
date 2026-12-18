// Page functions, like describe.ts: self-contained declarations run in the preview's main world.
import type { PatchExpect } from '../picker'
import { callSiteFrame, fiberOf, fiberStack, type PageFiber } from './describe'

export interface PatchLimits {
  name: number
  file: number
  servedFrom: number
  variables: number
  variableValue: number
  styleProperties: number
  fiberWalk: number
}

export interface InlineDeclaration {
  value: string
  priority: string
}

export interface PagePatch {
  editId: string
  expect: PatchExpect
  elements: Element[]
  // One entry per inline property the patch changed, its longhands and the shorthands it wrote,
  // with what the browser stored before and after.
  styles: {
    element: ElementCSSInlineStyle
    name: string
    before: InlineDeclaration
    after: InlineDeclaration
  }[]
  // Emptied once the page itself shows the text, so ending the patch keeps it.
  texts: { node: Text; value: string; before: string }[]
  // Elements that had no style attribute before the patch.
  unstyled: Element[]
  watcher: MutationObserver
}

// The elements the target's JSX line made under the same owner, as describe.ts counts producers.
export function producerElements(element: Element, limit: number): Element[] {
  const fiber = fiberOf(element)
  const stack = fiber ? fiberStack(fiber) : null
  const site = stack ? callSiteFrame(stack) : null
  const owner = fiber?._debugOwner ?? null
  if (!site || !owner) return [element]
  const found: Element[] = []
  const pending: PageFiber[] = owner.child ? [owner.child] : []
  for (let visited = 0; visited < limit; visited++) {
    const node = pending.pop()
    if (!node) break
    const nodeStack = node.tag === 5 ? fiberStack(node) : null
    if (
      nodeStack !== null &&
      node.stateNode instanceof Element &&
      callSiteFrame(nodeStack) === site &&
      !found.includes(node.stateNode)
    )
      found.push(node.stateNode)
    if (node.sibling) pending.push(node.sibling)
    if (node.child) pending.push(node.child)
  }
  return found.includes(element) ? found : [element]
}

// The watcher starts after the patch's own changes, so only changes the page makes itself reach it.
export function startPatch(
  elements: Element[],
  editId: string,
  css: Record<string, string>,
  text: string | null,
  expect: PatchExpect,
  confirmed: () => void
): PagePatch {
  const styles: PagePatch['styles'] = []
  const texts: PagePatch['texts'] = []
  const unstyled: Element[] = []
  for (const element of elements) {
    if (!(element instanceof HTMLElement || element instanceof SVGElement)) continue
    if (!element.hasAttribute('style')) unstyled.push(element)
    const before = inlineDeclarations(element, Object.keys(css))
    for (const [name, value] of Object.entries(css)) element.style.setProperty(name, value)
    const after = inlineDeclarations(element, Object.keys(css))
    for (const name of new Set([...before.keys(), ...after.keys()])) {
      const was = before.get(name) ?? { value: '', priority: '' }
      const now = after.get(name) ?? { value: '', priority: '' }
      if (was.value !== now.value || was.priority !== now.priority)
        styles.push({ element, name, before: was, after: now })
    }
    const node = element.firstChild
    if (text !== null && element.childNodes.length === 1 && node instanceof Text) {
      texts.push({ node, value: text, before: node.data })
      node.data = text
    }
  }
  const patch: PagePatch = {
    editId,
    expect,
    elements,
    styles,
    texts,
    unstyled,
    watcher: new MutationObserver((records) => {
      if (!patchConfirmed(patch, records)) return
      patch.texts = []
      patch.watcher.disconnect()
      confirmed()
    })
  }
  patch.watcher.observe(document.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['class']
  })
  return patch
}

// Chromium lists only longhands, and a longhand set through a var() shorthand reads as empty, so
// the shorthands named are read as well.
export function inlineDeclarations(
  element: ElementCSSInlineStyle,
  names: readonly string[]
): Map<string, InlineDeclaration> {
  return new Map(
    [...Array.from(element.style), ...names].map((name) => [
      name,
      {
        value: element.style.getPropertyValue(name),
        priority: element.style.getPropertyPriority(name)
      }
    ])
  )
}

// Restores only what still holds the patch's own values, so a hot update made since stays.
// Ownership is settled before anything changes, and removals run first: removing a shorthand the
// patch wrote clears its longhands, which must not hide a longhand the patch is about to restore.
export function endPatch(patch: PagePatch): void {
  patch.watcher.disconnect()
  const owned = patch.styles.filter(
    ({ element, name, after }) =>
      element.style.getPropertyValue(name) === after.value &&
      element.style.getPropertyPriority(name) === after.priority
  )
  for (const { element, name, before } of owned)
    if (!before.value) element.style.removeProperty(name)
  for (const { element, name, before } of owned)
    if (before.value) element.style.setProperty(name, before.value, before.priority)
  for (const element of patch.unstyled)
    if (element.getAttribute('style') === '') element.removeAttribute('style')
  for (const { node, value, before } of patch.texts) if (node.data === value) node.data = before
}

// The file write shows as a text node's data changing or a text node coming or going; a comment or
// an element appearing beside the text is not it.
function changesText(record: MutationRecord): boolean {
  if (record.type === 'characterData') return record.target instanceof Text
  return (
    record.type === 'childList' &&
    [...record.addedNodes, ...record.removedNodes].some((node) => node instanceof Text)
  )
}

// `expect` holds only what the patch never sets, and only a change of that kind counts: a class
// change for classes, a text change for text. Nothing to expect never confirms.
export function patchConfirmed(patch: PagePatch, records: MutationRecord[]): boolean {
  const { classIncludes, text } = patch.expect
  if (classIncludes.length === 0 && text === null) return false
  const changed = records.some(
    (record) =>
      (text === null ? record.attributeName === 'class' : changesText(record)) &&
      patch.elements.some((element) => element.contains(record.target))
  )
  return (
    changed &&
    patch.elements.some(
      (element) =>
        element.isConnected &&
        classIncludes.every((name) => element.classList.contains(name)) &&
        (text === null || element.textContent === text)
    )
  )
}

export function inlineProperties(element: Element, max: number): string[] {
  if (!(element instanceof HTMLElement || element instanceof SVGElement)) return []
  return Array.from(element.style).slice(0, max)
}

// Custom properties set on :root, html or :host by same-origin sheets, at any rule depth.
export function rootVariables(limits: PatchLimits): { name: string; value: string }[] {
  const found = new Map<string, string>()
  const visit = (rules: CSSRuleList): void => {
    for (const rule of Array.from(rules)) {
      if (found.size >= limits.variables) return
      if (rule instanceof CSSStyleRule) {
        const roots = rule.selectorText
          .split(',')
          .some((selector) => /^(?::root|html|:host)$/.test(selector.trim()))
        if (!roots) continue
        for (const name of Array.from(rule.style)) {
          const value = rule.style.getPropertyValue(name).trim()
          if (
            name.startsWith('--') &&
            name.length <= limits.name &&
            value.length <= limits.variableValue &&
            found.size < limits.variables
          )
            found.set(name, value)
        }
      } else if (rule instanceof CSSGroupingRule) visit(rule.cssRules)
    }
  }
  for (const sheet of Array.from(document.styleSheets)) {
    if (sheet.href && new URL(sheet.href).origin !== location.origin) continue
    try {
      visit(sheet.cssRules)
    } catch {
      // A sheet whose rules the page cannot read adds nothing.
    }
  }
  return Array.from(found, ([name, value]) => ({ name, value }))
}

export function cssEntries(limits: PatchLimits): { devIds: string[]; links: string[] } {
  const devIds = Array.from(document.querySelectorAll('style[data-vite-dev-id]'))
    .map((element) => (element.getAttribute('data-vite-dev-id') ?? '').split('?')[0])
    .filter((id) => id !== '' && id.length <= limits.file)
  const links: string[] = []
  for (const link of Array.from(document.querySelectorAll('link[rel~="stylesheet"][href]'))) {
    if (!(link instanceof HTMLLinkElement)) continue
    const url = new URL(link.href, location.href)
    if (url.origin === location.origin && url.pathname.length <= limits.file)
      links.push(url.pathname)
  }
  return { devIds: devIds.slice(0, limits.servedFrom), links: links.slice(0, limits.servedFrom) }
}

export const PATCH_FUNCTIONS = [
  producerElements,
  startPatch,
  inlineDeclarations,
  endPatch,
  changesText,
  patchConfirmed,
  inlineProperties,
  rootVariables,
  cssEntries
] as const
