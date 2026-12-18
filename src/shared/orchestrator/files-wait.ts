import type { t } from '../../renderer/src/strings/t'
import { namedFiles } from '../named-files'
import type { FileClash } from './queue'

const FILES_SHOWN = 3

// The task a queued task waits for and the files they share, for a sentence that names both.
export function fileWaitWords(
  { owner, files }: FileClash,
  say?: typeof t
): { title: string; files: string } {
  return { title: owner.title, files: namedFiles(files, FILES_SHOWN, say) }
}
