// @ts-check
// Signs Windows files with SSL.com's CodeSignTool against eSigner, the cloud key store that holds
// the code-signing certificate. The sign-in never reaches printed output: CodeSignTool's own
// output is shown only when it fails, and then with the sign-in masked.
import { readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { redact } from './mac-release-core.mjs'
import { run } from './mac-steps.mjs'

// The folder CodeSignTool was unpacked to; it also reads its settings from there.
export const CODE_SIGN_TOOL_VAR = 'CODE_SIGN_TOOL_PATH'
export const ESIGNER_VARS = ['ES_USERNAME', 'ES_PASSWORD', 'ES_CREDENTIAL_ID', 'ES_TOTP_SECRET']

// CodeSignTool can print a failure and still exit with code 0.
const FAILURE = /Error|Exception|Missing required option|Unmatched arguments/

/** @typedef {{ tool: string; username: string; password: string; credentialId: string; totpSecret: string }} EsignerSetup */

/**
 * @param {Record<string, string | undefined>} env
 * @returns {EsignerSetup}
 */
export function esignerSetup(env) {
  /** @param {string} name */
  const value = (name) => env[name] ?? ''
  const missing = [CODE_SIGN_TOOL_VAR, ...ESIGNER_VARS].filter((name) => value(name).trim() === '')
  if (missing.length > 0)
    throw new Error(
      `${missing.join(', ')} not set. Windows signing needs ${CODE_SIGN_TOOL_VAR}, the folder SSL.com's CodeSignTool is unpacked to, and the eSigner sign-in in ${ESIGNER_VARS.join(', ')}.`
    )
  return {
    tool: value(CODE_SIGN_TOOL_VAR),
    username: value('ES_USERNAME'),
    password: value('ES_PASSWORD'),
    credentialId: value('ES_CREDENTIAL_ID'),
    totpSecret: value('ES_TOTP_SECRET')
  }
}

/**
 * Arguments for `java`, passed without a shell, so no value needs quoting.
 * @param {string} jar
 * @param {EsignerSetup} setup
 * @param {string} file signed in place
 */
export function signArgs(jar, setup, file) {
  return [
    '-jar',
    jar,
    'sign',
    `-username=${setup.username}`,
    `-password=${setup.password}`,
    `-credential_id=${setup.credentialId}`,
    `-totp_secret=${setup.totpSecret}`,
    `-input_file_path=${file}`,
    '-override=true'
  ]
}

/**
 * @param {{ code: number; stdout: string; stderr: string }} result of CodeSignTool
 */
export function signed(result) {
  return result.code === 0 && !FAILURE.test(`${result.stdout}\n${result.stderr}`)
}

/** @param {EsignerSetup} setup */
function secretsOf(setup) {
  return [setup.username, setup.password, setup.credentialId, setup.totpSecret].sort(
    (a, b) => b.length - a.length
  )
}

/** @param {string} tool */
async function codeSignToolJar(tool) {
  const jars = (await readdir(join(tool, 'jar'))).filter((name) =>
    /^code_sign_tool-.+\.jar$/.test(name)
  )
  const [only] = jars
  if (jars.length !== 1 || !only)
    throw new Error(
      `expected one code_sign_tool jar in ${join(tool, 'jar')}, found ${jars.length}.`
    )
  return join(tool, 'jar', only)
}

/**
 * @param {string} file
 * @param {EsignerSetup} setup
 */
export async function signWithEsigner(file, setup) {
  const args = signArgs(await codeSignToolJar(setup.tool), setup, file)
  const result = await run('java', args, {
    env: { ...process.env, [CODE_SIGN_TOOL_VAR]: setup.tool }
  }).catch((error) => {
    throw new Error(
      `could not start java to sign ${basename(file)}; CodeSignTool needs Java 11 or newer: ${error instanceof Error ? error.message : error}`
    )
  })
  if (!signed(result))
    throw new Error(
      `CodeSignTool did not sign ${basename(file)} (exit code ${result.code}):\n${redact(`${result.stdout}\n${result.stderr}`.trim(), secretsOf(setup))}`
    )
  console.log(`Signed ${basename(file)}`)
}

/**
 * The part of the build config that signs every Windows file through eSigner and fails the build
 * when one is left unsigned. One SHA-256 signature per file: each one counts against the eSigner
 * plan's signings.
 * @param {EsignerSetup} setup
 * @returns {import('electron-builder').Configuration}
 */
export function esignerConfig(setup) {
  return {
    forceCodeSigning: true,
    win: {
      signtoolOptions: {
        signingHashAlgorithms: ['sha256'],
        sign: (task) => signWithEsigner(task.path, setup)
      }
    }
  }
}
