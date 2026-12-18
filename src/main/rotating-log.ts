import { appendFileSync, renameSync, statSync } from 'node:fs'
import { fileFailed, hasCode } from './errno'

export const LOG_LIMIT_BYTES = 1024 * 1024

// A failed rename (on Windows, over a `.1` another program holds) still lets the line in before it
// throws. Moly and the lid watchdog share start.log: if both rotate at once, the second rename finds
// the file gone, or can replace the `.1` the first one just made.
export function appendRotating(file: string, text: string, mode?: number): void {
  const size = statSync(file, { throwIfNoEntry: false })?.size ?? 0
  let rotateError: Error | undefined
  if (size > 0 && size + Buffer.byteLength(text) > LOG_LIMIT_BYTES) {
    try {
      renameSync(file, `${file}.1`)
    } catch (error) {
      if (!hasCode(error, 'ENOENT')) rotateError = fileFailed(`${file}.1`, error)
    }
  }
  appendFileSync(file, text, { mode })
  if (rotateError) throw rotateError
}
