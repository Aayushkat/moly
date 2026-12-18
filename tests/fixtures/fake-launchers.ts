import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { shellQuote, shPath } from '../../src/main/shell-quote'
import type { Platform } from '../../src/shared/platform'
import { npmNodeShim } from './cmd-shims'
import { hostPlatform } from '../test-home'

// Free of vitest, so the Playwright fixtures can load it too.

interface FakeFile {
  name: string
  text: string
  mode: number
}

/**
 * The files that make `script` a program named `name`, run by `node`. macOS: one sh launcher. Windows:
 * the layout npm writes for a package bin, which findCli accepts: `<name>.cmd` and its sh twin `<name>`
 * for Git Bash, both starting `<name>.cjs` beside them, which loads the script as argv[1], as on macOS.
 * The launchers name the entry relative to their own folder, so the script may sit on any drive.
 */
export function fakeLaunchers(
  name: string,
  node: string,
  script: string,
  platform: Platform
): FakeFile[] {
  if (platform === 'mac')
    return [
      {
        name,
        text: `#!/bin/sh\nexec ${shellQuote(node)} ${shellQuote(script)} "$@"\n`,
        mode: 0o755
      }
    ]
  const entry = `${name}.cjs`
  const quoted = JSON.stringify(script)
  const twin = `#!/bin/sh\nexec ${shellQuote(shPath(node, platform))} "$(dirname "$0")/${entry}" "$@"\n`
  return [
    { name: entry, text: `process.argv[1] = ${quoted}\nrequire(${quoted})\n`, mode: 0o644 },
    { name: `${name}.cmd`, text: npmNodeShim(entry), mode: 0o755 },
    { name, text: twin, mode: 0o755 }
  ]
}

/** Writes launchers for `fakes` (name → script) into `bin`, made if missing, and returns `bin` for PATH. */
export async function fakeBin(bin: string, fakes: Record<string, string>): Promise<string> {
  await mkdir(bin, { recursive: true })
  for (const [name, script] of Object.entries(fakes))
    for (const file of fakeLaunchers(name, process.execPath, script, hostPlatform))
      await writeFile(join(bin, file.name), file.text, { mode: file.mode })
  return bin
}
