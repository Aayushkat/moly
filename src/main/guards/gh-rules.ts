import { tEnglish } from '../../renderer/src/strings/english'
import type { Platform } from '../../shared/platform'
import { folderMatches } from './folder-rules'
import { envValue, inSession, type GuardEnv, type Refusal } from './guard-env'

export interface GhCall {
  command: string
  subcommand: string
  requestPath: string
  showToken: boolean
}

const VALUE_FLAGS = new Set([
  '-R',
  '--repo',
  '--hostname',
  '-X',
  '--method',
  '-F',
  '--field',
  '-f',
  '--raw-field',
  '-H',
  '--header',
  '--input',
  '-q',
  '--jq',
  '-t',
  '--template',
  '--cache',
  '-p',
  '--preview'
])

const STORED_LOGIN_COMMANDS = new Set([
  'token',
  'switch',
  'login',
  'logout',
  'refresh',
  'setup-git'
])

// "Not set yet" is the empty string, so an empty argument leaves the slot open for the next one.
export function parseGh(args: readonly string[]): GhCall {
  const call: GhCall = { command: '', subcommand: '', requestPath: '', showToken: false }
  let skip = false
  let positional = false
  for (const arg of args) {
    // Seen before the skipping below, which reads -t as --template's value flag.
    if (arg === '-t' || arg === '--show-token' || arg.startsWith('--show-token='))
      call.showToken = true
    if (skip) {
      skip = false
      continue
    }
    if (!positional) {
      if (arg === '--') {
        positional = true
        continue
      }
      if (VALUE_FLAGS.has(arg)) {
        skip = true
        continue
      }
      if (arg.startsWith('-')) continue
    }
    if (call.command === '') call.command = arg
    else if ((call.command === 'pr' || call.command === 'auth') && call.subcommand === '')
      call.subcommand = arg
    else if (call.command === 'api' && call.requestPath === '') call.requestPath = arg
  }
  return call
}

// Spans path segments: repos/o/r/pulls/1/x/merge is a merge too.
const PULL_MERGE = /\/pulls\/[0-9].*\/merge$/s

export function ghRefusal(call: GhCall, env: GuardEnv, platform: Platform): Refusal | null {
  const refused: Refusal = { code: 1, message: tEnglish('isolation.refused') }
  const session = inSession(env)
  if (session) {
    if (envValue(env, 'GH_TOKEN') === '') return refused
    if (!folderMatches('GH_CONFIG_DIR', env, platform)) return refused
    if (call.command === 'auth') {
      if (STORED_LOGIN_COMMANDS.has(call.subcommand)) return refused
      if (call.subcommand === 'status' && call.showToken) return refused
    }
  }
  const policy = envValue(env, 'MOLY_MERGE_POLICY') || 'pr'
  if (
    (policy === 'manual' || policy === 'pr') &&
    call.command === 'pr' &&
    call.subcommand === 'merge'
  )
    return { code: 1, message: tEnglish('mergeGuards.prMerge', { policy }) }
  if (call.command === 'api' && policy !== 'direct') {
    const path = call.requestPath.replace(/[?#].*$/s, '').replace(/\/$/, '')
    const apiMerge: Refusal = { code: 1, message: tEnglish('mergeGuards.apiMerge', { policy }) }
    if (path.endsWith('/merges')) return apiMerge
    if (PULL_MERGE.test(path) && policy !== 'pr-auto') return apiMerge
  }
  return null
}
