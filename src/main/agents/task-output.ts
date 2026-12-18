import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { t } from '../../renderer/src/strings/t'
import { TOOL_OUTPUT_LIMIT } from '../../shared/tool-output'

// Open without blocking on a pipe, then verify the same handle used for the read.
export async function readFileTail(file: string): Promise<string> {
  const handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined
      throw error
    }
  )
  if (!handle) return ''
  try {
    const info = await handle.stat()
    if (!info.isFile()) throw new Error(t('errors.taskOutputUnreadable'))
    const length = Math.min(info.size, TOOL_OUTPUT_LIMIT)
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await handle.read(buffer, 0, length, info.size - length)
    const text = buffer.toString('utf8', 0, bytesRead)
    return info.size > length ? text.slice(text.indexOf('\n') + 1) : text
  } finally {
    await handle.close()
  }
}
