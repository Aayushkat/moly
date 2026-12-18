const BARE_WORD = /^[\w@%+=:,./-]+$/

/** One word as bash reads it literally. */
export function bashWord(word: string): string {
  return BARE_WORD.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`
}
