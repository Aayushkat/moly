import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeAtomically } from '../atomic-write'
import { atPath, unlessCode } from '../errno'
import { messageOf } from '../../shared/errors'
import { t } from '../../renderer/src/strings/t'
import { withSandboxProfile } from './sandbox-profile'

// Grok reads custom profiles from this file in its GROK_HOME, next to any the user defines.
const SANDBOX_FILE = 'sandbox.toml'

// Sessions of different projects can start at once on one account; each read-modify-write of its
// file waits for the one before, so no profile is lost. One entry per Grok account.
const pending = new Map<string, Promise<void>>()

async function write(file: string, name: string, deny: string[]): Promise<void> {
  const text = await atPath(file, unlessCode('ENOENT', '', readFile(file, 'utf8')))
  let next: string | null
  try {
    next = withSandboxProfile(text, name, deny)
  } catch (error) {
    // Fails closed: a session started without its profile would see the other accounts' folders.
    throw new Error(t('errors.grok.sandboxFileUnreadable', { file, message: messageOf(error) }), {
      cause: error
    })
  }
  if (next !== null) await atPath(file, writeAtomically(file, next))
}

// Checked on every start, so a session that edited the file cannot widen the next one.
export function writeSandboxProfile(grokHome: string, name: string, deny: string[]): Promise<void> {
  const file = join(grokHome, SANDBOX_FILE)
  const done = (pending.get(file) ?? Promise.resolve()).then(() => write(file, name, deny))
  // The caller gets this write's failure; the next write in the queue only waits for it to end.
  const settled = done.catch(() => {})
  pending.set(file, settled)
  return done
}
