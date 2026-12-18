import { basename } from 'node:path'
import type { Platform } from '../shared/platform'

export const WINDOWS_FOLDER_NAME_MAX = 40

const DEVICE_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i

/** The folder a task's worktree gets for `branch`. On Windows it is kept short and to characters every
 *  tool accepts, so deep paths inside the project stay under the 260-character limit. */
export function worktreeFolderName(branch: string, platform: Platform): string {
  if (platform === 'mac') return basename(branch)
  const name = (branch.split('/').at(-1) ?? '')
    .replace(/[^A-Za-z0-9._-]/g, '-')
    .slice(0, WINDOWS_FOLDER_NAME_MAX)
    // Windows drops trailing dots, so `a.` and `a` would be one folder.
    .replace(/[.-]+$/, '')
  return name === '' || DEVICE_NAME.test(name) ? 'task' : name
}
