import { messageOf } from '../../shared/errors'
import { shorten } from '../../shared/latest-sentence'
import { splitLines } from '../../shared/lines'
import { redactSecrets, withoutFolders } from './redact'

const START_ERROR_MAX = 160

// An error as one line the author reads: its first line with words, no secret in it.
export function errorLine(error: unknown): string {
  return redactSecrets(splitLines(messageOf(error)).find((line) => line.trim() !== '') ?? '').trim()
}

// A start error's folders are the agent's install and home folders; only the file's name is kept.
export function startErrorLine(error: unknown): string {
  return shorten(withoutFolders(errorLine(error)), START_ERROR_MAX)
}
