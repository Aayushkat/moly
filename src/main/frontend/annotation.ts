import { FRONTEND_BATCH_OPEN } from '../../shared/frontend-mode'
import {
  pinElements,
  type ElementInfo,
  type ElementTarget,
  type PinTarget,
  type Size
} from '../../shared/frontend-mode'
import { t, tEnglish } from '../../renderer/src/strings/t'

export const BATCH_CONTEXT_TOKENS = 6_000

// The most of each page string a descriptor carries, counted in quoted characters; together they
// keep every kind within its token budget.
const CUT = {
  tag: 32,
  id: 32,
  classes: 120,
  text: 64,
  selector: 100,
  components: 60,
  shared: 40,
  color: 24,
  fontFamily: 28,
  keyword: 12,
  summary: 240,
  route: 100,
  title: 100,
  treeLine: 120,
  tree: 900,
  url: 200
} as const

const PLAIN_TAG = /^[a-z][a-z0-9-]*$/

export interface Snippet {
  file: string
  startLine: number
  endLine: number
  text: string
}

export interface DescribedPin {
  n: number
  target: PinTarget
  note: string
  // 1-based positions in the batch's image list.
  images: number[]
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

// Page text can never form markup or a line of its own inside the frame.
export function quotePage(text: string): string {
  return JSON.stringify(
    text
      .replace(/\r\n|[\r\n\u0085\u2028\u2029]/g, '⏎')
      .replaceAll('<', '‹')
      .replaceAll('>', '›')
  )
}

function quoted(text: string, max: number): string {
  const whole = quotePage(text)
  if (whole.length <= max + 2) return whole
  let kept = text.slice(0, max - 1)
  while (quotePage(`${kept}…`).length > max + 2) kept = kept.slice(0, -1)
  return quotePage(`${kept}…`)
}

function placeOf({ element, located: { source } }: ElementTarget): string {
  if (!source) return `selector ${quoted(element.selector, CUT.selector)} (no source found)`
  return `${source.file}:${source.line}${source.verified ? '' : ' (path not verified)'}`
}

function originOf(target: ElementTarget): string {
  const { components } = target.element
  const { shared } = target.located
  const parts = [placeOf(target)]
  if (components.length > 0) parts.push(quoted(components.join(' › '), CUT.components))
  if (shared === 'unknown') parts.push('maybe a shared component')
  else if (shared)
    parts.push(`shared component ${quoted(shared.component, CUT.shared)}, ${shared.places} places`)
  return parts.join(' · ')
}

function openingTag({ tag, id, classes }: ElementInfo): string {
  const name = PLAIN_TAG.test(tag) && tag.length <= CUT.tag ? tag : quoted(tag, CUT.tag)
  const idPart = id ? ` id=${quoted(id, CUT.id)}` : ''
  const classPart = classes.length > 0 ? ` class=${quoted(classes.join(' '), CUT.classes)}` : ''
  return `<${name}${idPart}${classPart}>`
}

function elementLines(target: ElementTarget): string[] {
  const { element } = target
  const { x, y, width, height } = element.box
  const { color, backgroundColor, fontSize, fontFamily, display, position } = element.styles
  const styles = [
    `color ${quoted(color, CUT.color)}`,
    `background-color ${quoted(backgroundColor, CUT.color)}`,
    `font-size ${quoted(fontSize, CUT.keyword)}`,
    `font-family ${quoted(fontFamily, CUT.fontFamily)}`,
    `display ${quoted(display, CUT.keyword)}`,
    `position ${quoted(position, CUT.keyword)}`
  ].join('; ')
  const box = `box ${Math.round(width)}×${Math.round(height)} at ${Math.round(x)},${Math.round(y)}`
  return [
    originOf(target),
    openingTag(element) + (element.text ? ` text ${quoted(element.text, CUT.text)}` : ''),
    `${box} · ${styles}`
  ]
}

function treeLines(tree: string[]): string[] {
  const lines: string[] = []
  let total = 0
  for (const line of tree) {
    const next = quoted(line, CUT.treeLine)
    total += next.length + 1
    if (total > CUT.tree) break
    lines.push(next)
  }
  return lines
}

function targetLines(n: number, target: PinTarget): string[] {
  switch (target.kind) {
    case 'element':
      return [`[${n}] element`, ...target.elements.flatMap(elementLines)]
    case 'area': {
      const { container, summary } = target
      return [
        `[${n}] area · ${originOf(container)} ${openingTag(container.element)} · ${quoted(summary.join(', '), CUT.summary)}`
      ]
    }
    case 'page': {
      const head = [
        `[${n}] page`,
        `route ${quoted(target.route, CUT.route)}`,
        `title ${quoted(target.title, CUT.title)}`
      ]
      const [page] = pinElements(target)
      const place = page ? ` (${placeOf(page)})` : ''
      if (target.component) head.push(quoted(target.component, CUT.components) + place)
      else if (page) head.push(placeOf(page))
      return [head.join(' · '), ...treeLines(target.tree)]
    }
  }
}

export function describePin({ n, target, note, images }: DescribedPin): string {
  const lines = targetLines(n, target)
  if (note) lines.push(`note: ${note}`)
  if (images.length > 0) lines.push(`images: ${images.join(', ')}`)
  return lines.join('\n')
}

function snippetBlock({ file, startLine, endLine, text }: Snippet): string {
  return `--- ${file} ${startLine}-${endLine}\n${text}`
}

// Snippets of one file that overlap or touch become one; files keep their first-seen order.
export function mergeSnippets(snippets: Snippet[]): Snippet[] {
  return [...Map.groupBy(snippets, ({ file }) => file).values()].flatMap((group) => {
    const merged: Snippet[] = []
    for (const next of group.sort((a, b) => a.startLine - b.startLine)) {
      const last = merged.at(-1)
      if (!last || next.startLine > last.endLine + 1) {
        merged.push({ ...next })
        continue
      }
      if (next.endLine <= last.endLine) continue
      const fresh = next.text.split('\n').slice(last.endLine + 1 - next.startLine)
      last.text = [last.text, ...fresh].join('\n')
      last.endLine = next.endLine
    }
    return merged
  })
}

// The first pin whose location a snippet shows; a snippet no pin points into counts as last.
function ownerOf(snippet: Snippet, pins: DescribedPin[]): number {
  const index = pins.findIndex(({ target }) =>
    pinElements(target).some(
      ({ located: { source } }) =>
        source?.file === snippet.file &&
        source.line >= snippet.startLine &&
        source.line <= snippet.endLine
    )
  )
  return index < 0 ? pins.length : index
}

function frame(pageLine: string, blocks: string[]): string {
  return [
    FRONTEND_BATCH_OPEN,
    tEnglish('prompts.frontendBatch'),
    pageLine,
    ...blocks.map((block) => `\n${block}`),
    '</frontend-batch>'
  ].join('\n')
}

function pageLineOf(pageUrl: string, { width, height }: Size): string {
  return `page: ${quoted(pageUrl, CUT.url)} · viewport ${width}×${height}`
}

// The frame around the blocks at its longest: the cut URL and the widest numbers. Each block adds
// its own two line breaks, so the parts never count less than the whole prompt.
function frameTokens(): number {
  const widest = { width: Number.MAX_VALUE, height: Number.MAX_VALUE }
  return estimateTokens(frame(pageLineOf('x'.repeat(CUT.url + 1), widest), []))
}

function blockTokens(block: string): number {
  return estimateTokens(`\n\n${block}`)
}

// Descriptors always stay, so the file:line of every pin does; notes are the author's and are not
// counted. Pins whose descriptors alone pass the budget are refused rather than sent over it.
export function fitContext(
  pins: DescribedPin[],
  snippets: Snippet[]
): { snippets: Snippet[]; dropped: number } {
  let total = pins.reduce(
    (sum, pin) => sum + blockTokens(describePin({ ...pin, note: '' })),
    frameTokens()
  )
  const costs = snippets.map((snippet) => blockTokens(snippetBlock(snippet)))
  total += costs.reduce((sum, cost) => sum + cost, 0)
  const dropOrder = snippets
    .map((snippet, index) => ({ index, owner: ownerOf(snippet, pins) }))
    .sort((a, b) => b.owner - a.owner || b.index - a.index)
  const dropped = new Set<number>()
  for (const { index } of dropOrder) {
    if (total <= BATCH_CONTEXT_TOKENS) break
    dropped.add(index)
    total -= costs[index]
  }
  if (total > BATCH_CONTEXT_TOKENS) throw new Error(t('frontend.batchTooLarge'))
  return { snippets: snippets.filter((_, index) => !dropped.has(index)), dropped: dropped.size }
}

export function buildBatchPrompt(input: {
  pageUrl: string
  viewport: Size
  pins: DescribedPin[]
  snippets: Snippet[]
  text?: string
}): string {
  const { pageUrl, viewport, pins, snippets, text } = input
  return frame(pageLineOf(pageUrl, viewport), [
    ...(text ? [text] : []),
    ...pins.map(describePin),
    ...snippets.map(snippetBlock)
  ])
}
