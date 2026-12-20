import { posix } from 'node:path'

/**
 * The executable Moly runs its own scripts with as Node (ELECTRON_RUN_AS_NODE). The installed Mac app
 * uses its Helper, whose LSUIElement keeps every such process out of the Dock; the main executable
 * would give each one a Dock icon.
 */
export function nodeRunner(mac: boolean, packaged: boolean, execPath: string): string {
  if (!mac || !packaged) return execPath
  const name = `${posix.basename(execPath)} Helper`
  return posix.join(execPath, '..', '..', 'Frameworks', `${name}.app`, 'Contents', 'MacOS', name)
}
