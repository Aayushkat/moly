import { t } from '../../renderer/src/strings/t'
import { shortCommit } from '../../shared/commit'
import { messageOf } from '../../shared/errors'
import { splitLines } from '../../shared/lines'
import { stderrOf } from '../git'
import { runFile } from '../process/spawn'

// An ad-hoc or unsigned bundle carries no identity, so both read as 'none'.
export type Signature =
  | { kind: 'none' }
  | { kind: 'signed'; identifier: string; authorities: readonly string[]; team: string }

// Runs codesign with the arguments and resolves to what it printed on stderr.
export type Codesign = (args: readonly string[]) => Promise<string>

const NOT_SIGNED = 'code object is not signed at all'
const IDENTITY_LINE = /^(Authority|TeamIdentifier)=/

// Reads what `codesign -dvv` prints to stderr; only -dvv lists the Authority chain. Null when the
// output names no complete signer, which is never taken as a match.
export function parseSignature(output: string): Signature | null {
  if (output.includes(NOT_SIGNED)) return { kind: 'none' }
  const authorities: string[] = []
  let identifier: string | null = null
  let team: string | null = null
  for (const line of splitLines(output)) {
    if (line === 'Signature=adhoc') return { kind: 'none' }
    const [, key, value = ''] = /^(\w+)=(.*)$/.exec(line) ?? []
    if (key === 'Authority') authorities.push(value)
    else if (key === 'Identifier') identifier = value
    else if (key === 'TeamIdentifier' && value !== 'not set') team = value
  }
  if (identifier === null || team === null || authorities.length === 0) return null
  return { kind: 'signed', identifier, authorities, team }
}

// An ad-hoc or unsigned copy takes any update; a signed one only an update with its identifier,
// certificate chain and team, or macOS treats it as another app and drops the permissions it had.
export function signedAlike(installed: Signature, update: Signature): boolean {
  if (installed.kind === 'none') return true
  return (
    update.kind === 'signed' &&
    update.identifier === installed.identifier &&
    update.team === installed.team &&
    update.authorities.join('\n') === installed.authorities.join('\n')
  )
}

// Throws when the update must not replace the installed app: a signed copy refuses an update
// signed otherwise, or one whose files changed after it was signed.
export async function checkUpdateSignature(
  o: { app: string; update: string; commit: string },
  codesign: Codesign = runCodesign
): Promise<void> {
  const installed = await readSignature(o.app, codesign)
  if (installed.kind === 'none') return
  const refused = (cause?: unknown): Error =>
    new Error(t('orchestrator.update.install.notSignedAlike', { commit: shortCommit(o.commit) }), {
      cause
    })
  if (!signedAlike(installed, await readSignature(o.update, codesign))) throw refused()
  await codesign(['--verify', '--strict', o.update]).catch((error: unknown) => {
    throw refused(error)
  })
}

async function readSignature(app: string, codesign: Codesign): Promise<Signature> {
  let output: string
  try {
    output = await codesign(['-dvv', app])
  } catch (error) {
    // codesign exits non-zero for an unsigned bundle, saying so on stderr.
    output = stderrOf(error)
    if (parseSignature(output)?.kind === 'none') return { kind: 'none' }
    throw unread(app, shownReason(output) || shownReason(messageOf(error)), error)
  }
  const signature = parseSignature(output)
  if (!signature) throw unread(app, t('orchestrator.update.install.noSigner'))
  return signature
}

// The certificate name and Team ID stay out of a message the author sees.
function shownReason(output: string): string {
  return splitLines(output)
    .filter((line) => !IDENTITY_LINE.test(line))
    .join('\n')
    .trim()
}

function unread(app: string, reason: string, cause?: unknown): Error {
  return new Error(t('orchestrator.update.install.signatureUnread', { path: app, reason }), {
    cause
  })
}

async function runCodesign(args: readonly string[]): Promise<string> {
  return (await runFile('codesign', args)).stderr
}
