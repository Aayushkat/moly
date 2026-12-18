const CHIP = /\[Image #([1-9]\d*)\]/g

interface ChipSpan extends TextRange {
  number: number
}

export interface TextRange {
  start: number
  end: number
}

// A chip is the text "[Image #N]"; image N is the Nth image of the same message. The same text goes
// to the agent as the label in front of the image.
function chipText(number: number): string {
  return `[Image #${number}]`
}

export function chipSpans(text: string, imageCount: number): ChipSpan[] {
  return [...text.matchAll(CHIP)].flatMap((match) => {
    const number = Number(match[1])
    return number >= 1 && number <= imageCount
      ? [{ start: match.index, end: match.index + match[0].length, number }]
      : []
  })
}

// The first chip of each image is the one that places it; a repeated chip stays plain text.
export function placingChips(text: string, imageCount: number): ChipSpan[] {
  const seen = new Set<number>()
  return chipSpans(text, imageCount).filter(({ number }) => {
    if (seen.has(number)) return false
    seen.add(number)
    return true
  })
}

export function hasChips(text: string, imageCount: number): boolean {
  return chipSpans(text, imageCount).length > 0
}

function renumber(text: string, imageCount: number, next: (number: number) => number): string {
  let result = ''
  let at = 0
  for (const span of chipSpans(text, imageCount)) {
    result += text.slice(at, span.start) + chipText(next(span.number))
    at = span.end
  }
  return result + text.slice(at)
}

export function shiftChips(text: string, offset: number, imageCount: number): string {
  return renumber(text, imageCount, (number) => number + offset)
}

export function remapChips(
  text: string,
  imageCount: number,
  numbers: ReadonlyMap<number, number>
): string {
  return renumber(text, imageCount, (number) => numbers.get(number) ?? number)
}

export function insertChips(
  text: string,
  range: TextRange,
  firstNumber: number,
  count: number
): { text: string; caret: number } {
  const before = text.slice(0, range.start)
  const after = text.slice(range.end)
  const chips = Array.from({ length: count }, (_, i) => chipText(firstNumber + i)).join(' ')
  const lead = before === '' || /\s$/.test(before) ? '' : ' '
  const trail = /^\s/.test(after) ? '' : ' '
  const inserted = lead + chips + trail
  return { text: before + inserted + after, caret: before.length + inserted.length }
}

// Keeps the items whose chip is still in the text and numbers the rest 1..n in their old order,
// so a deleted chip takes its image with it.
export function pruneChips<T>(text: string, items: readonly T[]): { text: string; items: T[] } {
  const present = new Set(chipSpans(text, items.length).map(({ number }) => number))
  if (present.size === items.length) return { text, items: [...items] }
  const numbers = new Map<number, number>()
  const kept = items.filter((_, index) => {
    if (!present.has(index + 1)) return false
    numbers.set(index + 1, numbers.size + 1)
    return true
  })
  return { text: remapChips(text, items.length, numbers), items: kept }
}

// A prompt saved before images had chips keeps all its images, whatever the edited text says.
export function editChips<T>(
  previousText: string,
  text: string,
  items: readonly T[]
): { text: string; items: T[] } {
  return hasChips(previousText, items.length)
    ? pruneChips(text, items)
    : { text, items: [...items] }
}

export function withoutChips(text: string, number: number): string {
  return text.replaceAll(chipText(number), '')
}

export function withoutImageChips(text: string): string {
  return text.replace(CHIP, '')
}

// A selection never starts or ends inside a chip, so a chip is edited whole.
export function snapSelection(
  spans: readonly ChipSpan[],
  selection: TextRange,
  previousCaret: number
): TextRange {
  const inside = (position: number): ChipSpan | undefined =>
    spans.find((span) => position > span.start && position < span.end)
  if (selection.start === selection.end) {
    const span = inside(selection.start)
    if (!span) return selection
    const caret = selection.start < previousCaret ? span.start : span.end
    return { start: caret, end: caret }
  }
  return {
    start: inside(selection.start)?.start ?? selection.start,
    end: inside(selection.end)?.end ?? selection.end
  }
}
