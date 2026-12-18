import { shellQuote } from '../../shell-quote'

type Quote = "'" | '"'

export interface ShellWord {
  kind: 'word'
  raw: string
  /** The word as the shell would pass it on, quotes and escapes removed. */
  text: string
  /** Set when the whole word is one quoted span. */
  quote: Quote | null
}

type ShellToken = ShellWord | { kind: 'space'; raw: string } | { kind: 'operator'; raw: string }

export const CONTINUATION = String.raw`\\\r?\n`

const OPERATOR = /\r?\n|[;&|]/y
const CONTINUATION_AT = new RegExp(CONTINUATION, 'y')
const SPACE = new RegExp(String.raw`(?:[^\S\n]|${CONTINUATION})+`, 'y')
// A `&` glued inside a word is read as part of an unquoted URL query, not as a background operator.
const PLAIN = /(?:[^\s;&|'"\\]|&(?=[^\s;&|]))+/y
const DOUBLE_QUOTED_ESCAPES = '"\\$`\n'

/**
 * Splits a command into shell words and the separators between them, so joining every `raw` gives the
 * command back. Backslash-newline is dropped as the shell drops it: inside a word it joins the two halves,
 * between words it is whitespace. An unterminated quote runs to the end.
 */
export function splitShellWords(command: string): ShellToken[] {
  const tokens: ShellToken[] = []
  let index = 0
  while (index < command.length) {
    const operator = matchAt(OPERATOR, command, index)
    const space = operator === null ? matchAt(SPACE, command, index) : null
    const token: ShellToken =
      operator !== null
        ? { kind: 'operator', raw: operator }
        : space !== null
          ? { kind: 'space', raw: space }
          : readWord(command, index)
    tokens.push(token)
    index += token.raw.length
  }
  return tokens
}

/** Writes masked word text back in the quoting the word had, so the preview reads like the source. */
export function requote(text: string, quote: Quote | null): string {
  if (quote === '"') return `"${text.replace(/"|\\(?=["\\$`\n]|$)/g, '\\$&')}"`
  if (quote === "'" && !text.includes("'")) return `'${text}'`
  const [word, ...rest] = splitShellWords(text)
  return rest.length === 0 && word?.kind === 'word' && word.text === text ? text : shellQuote(text)
}

function matchAt(pattern: RegExp, text: string, index: number): string | null {
  pattern.lastIndex = index
  return pattern.exec(text)?.[0] ?? null
}

function readWord(command: string, start: number): ShellWord {
  const parts: string[] = []
  const quotes: (Quote | null)[] = []
  let index = start
  while (index < command.length) {
    const char = command[index]
    if (char === "'") {
      const close = command.indexOf("'", index + 1)
      const end = close === -1 ? command.length : close
      parts.push(command.slice(index + 1, end))
      quotes.push("'")
      index = close === -1 ? end : close + 1
    } else if (char === '"') {
      index = readDoubleQuoted(command, index + 1, parts)
      quotes.push('"')
    } else if (char === '\\') {
      const continuation = matchAt(CONTINUATION_AT, command, index)
      if (continuation !== null) {
        index += continuation.length
        continue
      }
      parts.push(command[index + 1] ?? char)
      quotes.push(null)
      index += 2
    } else {
      const plain = matchAt(PLAIN, command, index)
      if (plain === null) break
      parts.push(plain)
      quotes.push(null)
      index += plain.length
    }
  }
  const end = Math.min(index, command.length)
  return {
    kind: 'word',
    raw: command.slice(start, end),
    text: parts.join(''),
    quote: quotes.length === 1 ? (quotes[0] ?? null) : null
  }
}

function readDoubleQuoted(command: string, start: number, parts: string[]): number {
  let chunk = start
  for (let index = start; index < command.length; index++) {
    const char = command[index]
    if (char === '"') {
      parts.push(command.slice(chunk, index))
      return index + 1
    }
    const next = command[index + 1]
    if (char === '\\' && next !== undefined && DOUBLE_QUOTED_ESCAPES.includes(next)) {
      parts.push(command.slice(chunk, index), next === '\n' ? '' : next)
      index++
      chunk = index + 1
    }
  }
  parts.push(command.slice(chunk))
  return command.length
}
