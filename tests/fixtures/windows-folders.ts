import { mkdir } from 'node:fs/promises'
import { vi } from 'vitest'

/**
 * For a test file that mocks node:fs/promises with `mkdir: vi.fn(actual.mkdir)`: Windows-shaped
 * folders are only recorded, since on the Mac they would be made in the working folder; the rest
 * are made. `vi.mocked(mkdir).mockReset()` undoes it.
 */
export async function recordWindowsFolders(): Promise<string[]> {
  const { mkdir: realMkdir } =
    await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  const recorded: string[] = []
  vi.mocked(mkdir).mockImplementation(async (folder, options) => {
    if (!String(folder).includes('\\')) return realMkdir(folder, options)
    recorded.push(String(folder))
    return undefined
  })
  return recorded
}
