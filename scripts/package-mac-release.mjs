// @ts-check
// Everything printed once the identity is known, electron-builder's log included, goes through
// redact(): the certificate name and Team ID must never reach a terminal or a log.
import { readdir, rm, stat } from 'node:fs/promises'
import { join, relative } from 'node:path'
import {
  NOTARY_PROFILE_VAR,
  RELEASE_DIR,
  gatekeeperAccepts,
  notaryProfile,
  parseIdentities,
  parseSubmission,
  pickIdentity,
  rejectionReport,
  releaseConfig,
  secretsOf
} from './mac-release-core.mjs'
import { checkNodeModules, packageWith, run, stepsOf } from './mac-steps.mjs'

const APP = join(RELEASE_DIR, process.arch === 'arm64' ? 'mac-arm64' : 'mac', 'Moly Lab.app')

if (process.platform !== 'darwin') {
  console.error('package:release failed: a macOS release can only be signed on a Mac.')
  process.exit(1)
}

const step = stepsOf('package:release')

await step('check node_modules', [], checkNodeModules)

const identity = await step('find the Developer ID certificate', [], async () => {
  const found = await run('security', ['find-identity', '-v', '-p', 'codesigning'])
  if (found.code !== 0) throw new Error('`security find-identity` could not list the keychain.')
  return pickIdentity(parseIdentities(found.stdout), process.env['CSC_NAME'])
})
const secrets = secretsOf(identity)

const profile = await step('check the notary profile', secrets, async () => {
  const name = notaryProfile(process.env)
  const history = await run('xcrun', [
    'notarytool',
    'history',
    '--keychain-profile',
    name,
    '--output-format',
    'json'
  ])
  if (history.code !== 0)
    throw new Error(
      `notarytool could not use the keychain profile named in ${NOTARY_PROFILE_VAR}. Check the name, or store it again with \`xcrun notarytool store-credentials <profile-name>\`. notarytool said:\n${history.stderr || history.stdout}`
    )
  return name
})

await step('build the app', secrets, async () => {
  const built = await run('npm', ['run', 'build'], { echo: secrets })
  if (built.code !== 0) throw new Error(`npm run build exited with code ${built.code}.`)
})

const dmg = await step('sign the app and package the .dmg', secrets, async () => {
  await rm(RELEASE_DIR, { recursive: true, force: true })
  await packageWith((build) => releaseConfig(build, identity.hash), secrets)
  const images = (await readdir(RELEASE_DIR)).filter((name) => name.endsWith('.dmg'))
  const [only] = images
  if (images.length !== 1 || !only)
    throw new Error(`expected one .dmg in ${RELEASE_DIR}, found ${images.length}.`)
  return join(RELEASE_DIR, only)
})

await step('notarize the .dmg', secrets, async () => {
  console.log("Waiting for Apple's notary service; this takes a few minutes.")
  const submitted = await run('xcrun', [
    'notarytool',
    'submit',
    dmg,
    '--keychain-profile',
    profile,
    '--wait',
    '--output-format',
    'json'
  ])
  const submission = parseSubmission(submitted.stdout)
  if (!submission)
    throw new Error(
      `notarytool could not submit the .dmg:\n${submitted.stderr || submitted.stdout}`
    )
  if (submission.status === 'Accepted') return
  const log = await run('xcrun', [
    'notarytool',
    'log',
    submission.id,
    '--keychain-profile',
    profile
  ])
  throw new Error(rejectionReport(submission, log.stdout || log.stderr))
})

await step('staple the notarization ticket to the .dmg', secrets, async () => {
  const stapled = await run('xcrun', ['stapler', 'staple', dmg], { echo: secrets })
  if (stapled.code !== 0) throw new Error(`stapler exited with code ${stapled.code}.`)
})

await step('verify the signature', secrets, async () => {
  const verified = await run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', APP], {
    echo: secrets
  })
  if (verified.code !== 0) throw new Error(`codesign rejected ${APP}.`)
})

await step('check Gatekeeper accepts the app and the .dmg', secrets, async () => {
  const checks = [
    { item: APP, args: ['-a', '-vv', APP] },
    { item: dmg, args: ['-a', '-vv', '-t', 'open', '--context', 'context:primary-signature', dmg] }
  ]
  for (const { item, args } of checks) {
    const assessed = await run('spctl', args, { echo: secrets })
    if (!gatekeeperAccepts(`${assessed.stdout}\n${assessed.stderr}`))
      throw new Error(`Gatekeeper does not accept ${item} as notarized Developer ID software.`)
  }
  const megabytes = ((await stat(dmg)).size / 1024 / 1024).toFixed(1)
  console.log(`\nRelease: ${relative('.', dmg)} (${megabytes} MB)`)
})
