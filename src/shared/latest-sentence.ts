import { t } from '../renderer/src/strings/t'

export function stripFences(text: string): string {
  return text.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*(?:[\s\S]*?^ {0,3}\1[`~]*[ \t]*$|[\s\S]*)/gmu, ' ')
}

export function plainText(reply: string): string {
  return stripFences(reply)
    .replace(/^\s*(?:[-*+>]|#+|\d+\.)\s+/gmu, '')
    .replace(
      /(?<![\p{L}\p{N}_*])(\*\*|__|\*|_)(?=\S)(.*?\S)\1(?![\p{L}\p{N}_*])/gu,
      (match: string, marker: string, text: string) =>
        marker.startsWith('_') && !text.includes(' ') ? match : text
    )
    .replace(/`/gu, '')
}

// The last plain statement of the reply: markdown marks dropped and a closing offer such as
// "Want me to push?" skipped when an earlier sentence exists.
export function latestSentence(reply: string): string {
  const plain = plainText(reply)
  const sentences = [...new Intl.Segmenter('en', { granularity: 'sentence' }).segment(plain)]
    .map(({ segment }) => segment.trim())
    .filter(Boolean)
  const statements = sentences.filter((sentence) => !sentence.endsWith('?'))
  return statements.at(-1) ?? sentences.at(-1) ?? ''
}

export function shorten(text: string, max: number): string {
  const chars = Array.from(text.replace(/\s+/gu, ' ').trim())
  if (chars.length <= max) return chars.join('')
  const suffix = t('notifications.ellipsis')
  const prefixLength = max - Array.from(suffix).length
  const prefix = chars.slice(0, prefixLength).join('')
  const cut = chars[prefixLength] === ' ' ? prefix.length : prefix.lastIndexOf(' ')
  return (cut > 0 ? prefix.slice(0, cut) : prefix) + suffix
}
