import type { ConversationSnippetSegment } from '../../shared/types'

// Scripts written without spaces between words: every position starts a word.
const UNSPACED = String.raw`\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}`
const NOT_WORD = String.raw`[^\p{L}\p{N}\p{M}]`
const BREAKS_WORD = new RegExp(`(?:${NOT_WORD}|[${UNSPACED}])$`, 'u')
const STARTS_ANYWHERE = new RegExp(`^(?:${NOT_WORD}|[${UNSPACED}])`, 'u')
const EDGES = new RegExp(`^${NOT_WORD}+|${NOT_WORD}+$`, 'gu')

export function searchWords(query: string): string[] {
  return query
    .split(/\s+/u)
    .map((word) => word.replace(EDGES, '').toLowerCase())
    .filter(Boolean)
}

function* wordStarts(text: string, word: string): Generator<number> {
  const anywhere = STARTS_ANYWHERE.test(word)
  for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) {
    if (anywhere || at === 0 || BREAKS_WORD.test(text.slice(0, at))) yield at
  }
}

// A query without words matches nothing.
export function startsEveryWord(text: string, words: readonly string[]): boolean {
  if (words.length === 0) return false
  const folded = text.toLowerCase()
  return words.every((word) => !wordStarts(folded, word).next().done)
}

export function markWordStarts(
  text: string,
  words: readonly string[]
): ConversationSnippetSegment[] {
  const folded = text.toLowerCase()
  // Case folding that changes the length would shift every mark.
  if (folded.length !== text.length) return [{ text, match: false }]
  const marked = new Array<boolean>(text.length).fill(false)
  for (const word of words) {
    for (const at of wordStarts(folded, word)) marked.fill(true, at, at + word.length)
  }
  const segments: ConversationSnippetSegment[] = []
  for (let at = 0; at < text.length;) {
    let end = at
    while (end < text.length && marked[end] === marked[at]) end++
    segments.push({ text: text.slice(at, end), match: marked[at] })
    at = end
  }
  return segments
}
