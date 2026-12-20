// Text from outside can carry characters nobody sees that an agent still reads: Unicode tags decode
// to ASCII, zero-width runs encode bytes, bidi controls reorder what is shown. Characters that real
// text needs (joiners, direction marks, variation selectors) stay only where they do their job,
// judged against the last character kept, so a run of them cannot survive.

const KINDS = ['tag', 'direction', 'zero-width', 'variation-selector', 'control', 'other'] as const

export type HiddenKind = (typeof KINDS)[number]

export type Removed = { count: number; kinds: HiddenKind[] }

export type Around = { before: string; after: string }

// The three subdivision flags emoji fonts draw (England, Scotland, Wales); any other tag run hides text.
const SUBDIVISION_FLAG =
  /\u{1F3F4}\u{E0067}\u{E0062}(?:\u{E0065}\u{E006E}\u{E0067}|\u{E0073}\u{E0063}\u{E0074}|\u{E0077}\u{E006C}\u{E0073})\u{E007F}/u
const LINE_BREAK = /\r\n?/u
const TAG = /[\u{E0000}-\u{E007F}]/u
const BIDI = /[\u202A-\u202E\u2066-\u2069]/u
// eslint-disable-next-line no-misleading-character-class -- lone invisible marks are what this removes
const ZERO_WIDTH = /[\u00AD\u034F\u180E\u200B\u2060-\u2064\uFEFF]/u
// eslint-disable-next-line no-control-regex -- control characters are what this removes; tab, LF and CR stay out
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/u
const OTHER = /[\u115F\u1160\u206A-\u206F\u3164\uFFA0\uFFF9-\uFFFB]/u
const JOINER = /[\u200C\u200D]/u
const DIRECTION_MARK = /[\u061C\u200E\u200F]/u
const SELECTOR = /[\u180B-\u180D\u180F\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/u

const ALWAYS_HIDDEN: [RegExp, HiddenKind][] = [
  [TAG, 'tag'],
  [BIDI, 'direction'],
  [ZERO_WIDTH, 'zero-width'],
  [CONTROL, 'control'],
  [OTHER, 'other']
]

const CANDIDATE_SOURCE = [
  SUBDIVISION_FLAG,
  LINE_BREAK,
  ...ALWAYS_HIDDEN.map(([pattern]) => pattern),
  JOINER,
  DIRECTION_MARK,
  SELECTOR
]
  .map((pattern) => pattern.source)
  .join('|')
const CANDIDATES = new RegExp(CANDIDATE_SOURCE, 'gu')
const CANDIDATE = new RegExp(CANDIDATE_SOURCE, 'u')

const EMOJI = /\p{Extended_Pictographic}/u
const EMOJI_BEFORE_JOINER = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F]/u
const KEYCAP_BASE = /[0-9#*]/u
const IDEOGRAPH = /\p{Ideographic}/u
const MONGOLIAN = /\p{sc=Mongolian}/u
const TEXT_OR_EMOJI_SELECTOR = /[\uFE0E\uFE0F]/u
const MONGOLIAN_SELECTOR = /[\u180B-\u180D\u180F]/u
const IDEOGRAPHIC_SELECTOR = /[\uFE00-\uFE02\u{E0100}-\u{E01EF}]/u
// Letters and marks of scripts whose words need joiners: Arabic-script ZWNJ after a letter or a
// diacritic, Indic and Burmese conjuncts, Khmer. Script extensions count, as Arabic diacritics are shared.
const JOINING_SCRIPT =
  /(?=[\p{L}\p{M}])[\p{scx=Arabic}\p{scx=Syriac}\p{scx=Nko}\p{scx=Adlam}\p{scx=Mongolian}\p{scx=Devanagari}\p{scx=Bengali}\p{scx=Gurmukhi}\p{scx=Gujarati}\p{scx=Oriya}\p{scx=Tamil}\p{scx=Telugu}\p{scx=Kannada}\p{scx=Malayalam}\p{scx=Sinhala}\p{scx=Myanmar}\p{scx=Khmer}]/u
// A letter, not any character of the script: the Arabic letter mark is in the script and means nothing alone.
const RIGHT_TO_LEFT_LETTER =
  /(?=\p{L})[\p{sc=Hebrew}\p{sc=Arabic}\p{sc=Syriac}\p{sc=Thaana}\p{sc=Nko}\p{sc=Adlam}]/u

const characterBefore = (text: string, index: number): string | undefined =>
  [...text.slice(Math.max(0, index - 2), index)].at(-1)

function characterAt(text: string, index: number): string | undefined {
  const code = text.codePointAt(index)
  return code === undefined ? undefined : String.fromCodePoint(code)
}

function hiddenKind(
  character: string,
  previous: string | undefined,
  next: string | undefined,
  isRightToLeft: () => boolean
): HiddenKind | null {
  const always = ALWAYS_HIDDEN.find(([pattern]) => pattern.test(character))
  if (always) {
    return always[1]
  }
  if (JOINER.test(character)) {
    const joins =
      previous !== undefined &&
      ((JOINING_SCRIPT.test(previous) && !SELECTOR.test(previous)) ||
        joinsEmoji(previous, character, next))
    return joins ? null : 'zero-width'
  }
  if (DIRECTION_MARK.test(character)) {
    const inPlace = isRightToLeft() && (previous === undefined || !DIRECTION_MARK.test(previous))
    return inPlace ? null : 'direction'
  }
  return previous !== undefined && selects(previous, character, next) ? null : 'variation-selector'
}

function joinsEmoji(previous: string, joiner: string, next: string | undefined): boolean {
  return (
    joiner === '\u200D' &&
    EMOJI_BEFORE_JOINER.test(previous) &&
    next !== undefined &&
    EMOJI.test(next)
  )
}

/** Whether a selector follows a base that has the form it picks. */
function selects(base: string, selector: string, next: string | undefined): boolean {
  if (TEXT_OR_EMOJI_SELECTOR.test(selector)) {
    return EMOJI.test(base) || (KEYCAP_BASE.test(base) && next === '\u20E3')
  }
  if (MONGOLIAN_SELECTOR.test(selector)) {
    return MONGOLIAN.test(base) && !CANDIDATE.test(base)
  }
  return IDEOGRAPHIC_SELECTOR.test(selector) && IDEOGRAPH.test(base)
}

/** Text with the hidden characters taken out; `removed` is null when none went. CRLF and a lone CR
 *  become LF without counting. `around` is the text either side when this goes in between, so a
 *  joiner or selector at an edge keeps its context. */
export function stripHidden(
  text: string,
  around?: Around
): { text: string; removed: Removed | null } {
  const found = new Set<HiddenKind>()
  let count = 0
  let rightToLeft: boolean | undefined
  const isRightToLeft = (): boolean =>
    (rightToLeft ??=
      RIGHT_TO_LEFT_LETTER.test(text) ||
      (around !== undefined &&
        (RIGHT_TO_LEFT_LETTER.test(around.before) || RIGHT_TO_LEFT_LETTER.test(around.after))))
  let previousKept =
    around === undefined ? undefined : characterBefore(around.before, around.before.length)
  let scanned = 0
  const cleaned = text.replace(CANDIDATES, (match: string, at: number) => {
    const previous = at > scanned ? characterBefore(text, at) : previousKept
    scanned = at + match.length
    if (SUBDIVISION_FLAG.test(match)) {
      previousKept = '\u{E007F}'
      return match
    }
    if (LINE_BREAK.test(match)) {
      previousKept = '\n'
      return '\n'
    }
    const next =
      characterAt(text, scanned) ??
      (around === undefined ? undefined : characterAt(around.after, 0))
    const kind = hiddenKind(match, previous, next, isRightToLeft)
    if (kind === null) {
      previousKept = match
      return match
    }
    previousKept = previous
    count++
    found.add(kind)
    return ''
  })
  return {
    text: cleaned,
    removed: count === 0 ? null : { count, kinds: KINDS.filter((kind) => found.has(kind)) }
  }
}

/** Adds two removals, as one notice covers several pastes. */
export function mergeRemovals(a: Removed | null, b: Removed | null): Removed | null {
  if (a === null || b === null) {
    return a ?? b
  }
  return {
    count: a.count + b.count,
    kinds: KINDS.filter((kind) => a.kinds.includes(kind) || b.kinds.includes(kind))
  }
}

/** `pasted` put into `value` over `range`, cleaned against the characters either side of the range. */
export function pasteClean(
  value: string,
  range: { start: number; end: number },
  pasted: string
): { value: string; caret: number; removed: Removed | null } {
  const before = value.slice(0, range.start)
  const after = value.slice(range.end)
  const { text, removed } = stripHidden(pasted, { before, after })
  return { value: `${before}${text}${after}`, caret: before.length + text.length, removed }
}
