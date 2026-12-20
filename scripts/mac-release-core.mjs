// @ts-check

export const RELEASE_DIR = 'dist/release'
export const ENTITLEMENTS = 'build/entitlements.mac.plist'
// Agents run as the main executable, so only it carries the device, contacts and Apple Events
// entitlements; the helper processes get only the JIT.
export const HELPER_ENTITLEMENTS = 'build/entitlements.mac.inherit.plist'
export const NOTARY_PROFILE_VAR = 'MOLY_NOTARY_PROFILE'
export const NOTARY_KEY_VARS = ['MOLY_NOTARY_KEY', 'MOLY_NOTARY_KEY_ID', 'MOLY_NOTARY_ISSUER']

const DEVELOPER_ID = 'Developer ID Application:'
const REDACTED = '[signing identity]'

// A certificate file electron-builder would sign with instead of the identity checked in the keychain.
const CERTIFICATE_FILE_VARS = ['CSC_LINK', 'CSC_KEY_PASSWORD']

/** @typedef {{ hash: string; name: string }} SigningIdentity */

/**
 * @param {string} output of `security find-identity -v -p codesigning`
 * @returns {SigningIdentity[]}
 */
export function parseIdentities(output) {
  return [...output.matchAll(/^\s*\d+\)\s+([0-9A-F]{40})\s+"(.+)"\s*$/gm)].map((match) => ({
    hash: match[1] ?? '',
    name: match[2] ?? ''
  }))
}

/**
 * @param {SigningIdentity[]} identities
 * @returns {SigningIdentity[]} the Developer ID Application ones
 */
function developerIds(identities) {
  return identities.filter((identity) => identity.name.startsWith(DEVELOPER_ID))
}

/**
 * The one Developer ID Application identity to sign with; `wanted` (CSC_NAME) picks among several.
 * Messages count identities and never name one.
 * @param {SigningIdentity[]} identities
 * @param {string | undefined} wanted
 * @returns {SigningIdentity}
 */
export function pickIdentity(identities, wanted) {
  const signers = developerIds(identities)
  if (signers.length === 0) {
    const others =
      identities.length === 0
        ? ''
        : ` (only ${identities.length} other kind of code-signing identity, which cannot sign a release)`
    throw new Error(
      `no Developer ID Application certificate is in the keychain${others}. Download it from developer.apple.com > Certificates and open it to add it to the login keychain.`
    )
  }
  const want = wanted?.trim()
  const matching = want
    ? signers.filter(
        (identity) => identity.hash === want.toUpperCase() || identity.name.includes(want)
      )
    : signers
  const [only] = matching
  if (matching.length === 1 && only) return only
  if (want)
    throw new Error(
      matching.length === 0
        ? 'CSC_NAME matches no Developer ID Application certificate in the keychain. Set it to part of the certificate name, or unset it when only one is installed.'
        : `CSC_NAME matches ${matching.length} Developer ID Application certificates. Set it to the certificate's SHA-1 hash from \`security find-identity -v -p codesigning\`.`
    )
  throw new Error(
    `${matching.length} Developer ID Application certificates are in the keychain. Set CSC_NAME to part of the name of the one to sign with.`
  )
}

/** @typedef {{ kind: 'adhoc' } | { kind: 'developer-id'; authority: string; teamId: string }} Signature */

/**
 * @param {string} output of `codesign -dv --verbose=2`, which writes it to stderr
 * @returns {Signature | null} null for any other signature, such as an Apple Development one; a
 *   Developer ID Authority ends in its Team ID, so secretsOf masks both from the Authority alone
 */
export function parseSignature(output) {
  if (/^Signature=adhoc$/m.test(output)) return { kind: 'adhoc' }
  const authority = /^Authority=(.+)$/m.exec(output)?.[1]?.trim()
  const teamId = /^TeamIdentifier=([A-Z0-9]{10})$/m.exec(output)?.[1]
  if (!authority?.startsWith(DEVELOPER_ID) || !teamId || !authority.endsWith(`(${teamId})`))
    return null
  return { kind: 'developer-id', authority, teamId }
}

/**
 * The keychain identity that signs a build the way `signature` was signed. A renewed certificate
 * keeps the name, so any match gives the same Authority and Team ID. The message names neither.
 * @param {SigningIdentity[]} identities
 * @param {{ authority: string }} signature
 * @returns {SigningIdentity}
 */
export function identityFor(identities, signature) {
  const match = identities.find((identity) => identity.name === signature.authority)
  if (!match)
    throw new Error(
      "no certificate in this Mac's keychain signs like the installed copy, so a new build would lose its Developer ID signature. Add the installed copy's Developer ID Application certificate with its private key to the login keychain."
    )
  return match
}

/**
 * @param {Signature | null} built
 * @param {{ authority: string; teamId: string }} installed
 */
export function sameSigner(built, installed) {
  return (
    built?.kind === 'developer-id' &&
    built.authority === installed.authority &&
    built.teamId === installed.teamId
  )
}

/**
 * How notarytool signs in: a keychain profile on a Mac that stored one, or an App Store Connect
 * API key (the .p8 file's path, its key ID and the issuer ID) where none can be stored ahead, as on
 * a CI runner.
 * @param {Record<string, string | undefined>} env
 * @returns {{ args: string[]; source: string }}
 */
export function notaryAuth(env) {
  const profile = env[NOTARY_PROFILE_VAR]?.trim()
  if (profile)
    return {
      args: ['--keychain-profile', profile],
      source: `the keychain profile named in ${NOTARY_PROFILE_VAR}`
    }
  const [key = '', keyId = '', issuer = ''] = NOTARY_KEY_VARS.map((name) => env[name]?.trim() ?? '')
  const missing = NOTARY_KEY_VARS.filter((name) => !env[name]?.trim())
  if (missing.length === 0)
    return {
      args: ['--key', key, '--key-id', keyId, '--issuer', issuer],
      source: `the App Store Connect API key in ${NOTARY_KEY_VARS.join(', ')}`
    }
  if (missing.length < NOTARY_KEY_VARS.length)
    throw new Error(
      `${missing.join(', ')} not set. An App Store Connect API key needs all of ${NOTARY_KEY_VARS.join(', ')}.`
    )
  throw new Error(
    `${NOTARY_PROFILE_VAR} is not set. Set it to the name of a notarytool keychain profile; create one with \`xcrun notarytool store-credentials <profile-name>\`. Or set ${NOTARY_KEY_VARS.join(', ')} to an App Store Connect API key.`
  )
}

/**
 * Everything that would identify the signer in printed output: the certificate's hash and name,
 * the person or company in it, and its Team ID.
 * @param {{ name: string; hash?: string }} identity
 * @returns {string[]}
 */
export function secretsOf(identity) {
  const holder = identity.name.slice(DEVELOPER_ID.length)
  const teamId = /\(([A-Z0-9]{10})\)$/.exec(holder)?.[1]
  return [
    identity.hash ?? '',
    identity.name,
    holder.replace(/\([A-Z0-9]{10}\)$/, '').trim(),
    teamId ?? ''
  ]
    .filter((secret) => secret.length > 0)
    .sort((a, b) => b.length - a.length)
}

/**
 * What identifies each valid Developer ID Application certificate in the keychain, for privacy-scan.
 * @param {string} output of `security find-identity -v -p codesigning`
 * @returns {string[]}
 */
export function developerIdSecrets(output) {
  return developerIds(parseIdentities(output)).flatMap(secretsOf)
}

/**
 * Masks each secret where it stands as a whole word, in any case, so a holder named like part of a
 * path does not mask the path.
 * @param {string} text
 * @param {string[]} secrets longest first, so a name is masked before the parts inside it
 */
export function redact(text, secrets) {
  if (secrets.length === 0) return text
  const alternatives = secrets.map((secret) => secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return text.replace(new RegExp(`(?<!\\w)(?:${alternatives.join('|')})(?!\\w)`, 'gi'), REDACTED)
}

/**
 * package.json's build config signed with Developer ID and the hardened runtime for this run only.
 * It is not notarized: package:release notarizes the .dmg, which covers the app inside it, and a
 * build made on this Mac to replace an installed copy carries no quarantine flag for Gatekeeper.
 * @template {{ mac?: object }} Base
 * @param {Base} base
 * @param {string} identityHash
 */
export function developerIdConfig(base, identityHash) {
  return {
    ...base,
    forceCodeSigning: true,
    mac: {
      ...base.mac,
      identity: identityHash,
      hardenedRuntime: true,
      entitlements: ENTITLEMENTS,
      entitlementsInherit: HELPER_ENTITLEMENTS,
      notarize: false
    }
  }
}

/**
 * developerIdConfig with a signed .dmg written to dist/release, so dist/mac-arm64 stays the build
 * that app:install, e2e:packaged and self-update use.
 * @template {{ mac?: object; dmg?: object; directories?: object }} Base
 * @param {Base} base
 * @param {string} identityHash
 */
export function releaseConfig(base, identityHash) {
  const signed = developerIdConfig(base, identityHash)
  return {
    ...signed,
    directories: { ...base.directories, output: RELEASE_DIR },
    mac: { ...signed.mac, target: 'dmg' },
    dmg: { ...base.dmg, sign: true }
  }
}

/**
 * @param {Record<string, string | undefined>} env
 * @returns {Record<string, string | undefined>} env for electron-builder, signing from the keychain
 */
export function releaseEnv(env) {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !CERTIFICATE_FILE_VARS.includes(name))
  )
}

/** @typedef {{ id: string; status: string; message: string }} Submission */

/**
 * @param {string} json output of `xcrun notarytool submit --wait --output-format json`
 * @returns {Submission | null} null when the output is no submission result; the caller shows it
 */
export function parseSubmission(json) {
  /** @type {unknown} */
  let parsed
  try {
    parsed = JSON.parse(json)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const { id, status, message } = /** @type {Record<string, unknown>} */ (parsed)
  if (typeof id !== 'string' || typeof status !== 'string') return null
  return { id, status, message: typeof message === 'string' ? message : '' }
}

/**
 * @param {Submission} submission
 * @param {string} log output of `xcrun notarytool log`, which lists each issue Apple found
 */
export function rejectionReport(submission, log) {
  const outcome = [submission.status, submission.message].filter(Boolean).join(': ')
  return `Apple did not accept the .dmg (${outcome}).\nnotarytool log:\n${log.trim()}`
}

/**
 * @param {string} output of `spctl -a -vv`, which writes its verdict to stderr
 * @returns {boolean} whether Gatekeeper accepts the item as notarized Developer ID software
 */
export function gatekeeperAccepts(output) {
  return /: accepted$/m.test(output) && /^source=Notarized Developer ID$/m.test(output)
}
