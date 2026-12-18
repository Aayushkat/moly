import { en } from '../../src/renderer/src/strings/en'
import type { Translation } from '../../src/renderer/src/strings/t'

export const RU_MARK = 'Ⓡ '

// Every English string marked, so text that follows the author's language differs from English.
export function rewrittenRu(): Translation<'ru'> {
  const rewrite = (node: object): object =>
    Object.fromEntries(
      Object.entries(node).map(([key, value]) => [
        key,
        typeof value === 'string' ? `${RU_MARK}${value}` : rewrite(value)
      ])
    )
  return rewrite(en)
}
