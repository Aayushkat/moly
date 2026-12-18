import { runFile } from '../../process/spawn'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Platform } from '../../../shared/platform'
import type { SkillSource } from '../../../shared/types'
import { LocalizedError } from '../../../shared/localized-error'
import { realWithin } from '../../path-check'
import { paths } from '../../paths'
import { platform as systemPlatform } from '../../platform'
import { withTempDir } from '../tree'
import { shPath } from '../../shell-quote'
import { splitLines } from '../../../shared/lines'

export type GitSkillRunner = (
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; timeout: number; signal?: AbortSignal }
) => Promise<string>
export const runGit: GitSkillRunner = async (args, options) =>
  (await runFile('git', args, { ...options, maxBuffer: 1024 * 1024 })).stdout

export function parseSkillGitUrl(input: string): { url: string; rest: string } {
  const invalid = (): never => {
    throw new LocalizedError('skills.gitUrlInvalid')
  }
  if (/\s/.test(input) || Array.from(input).some((char) => char.charCodeAt(0) <= 0x1f))
    return invalid()
  if (/^git@[a-zA-Z0-9.-]+:[^/\s][^\s]*$/.test(input)) return { url: input, rest: '' }
  if (!/^https:\/\//.test(input) && !/^ssh:\/\//.test(input)) return invalid()
  let url: URL
  try {
    url = new URL(input)
  } catch {
    return invalid()
  }
  if (
    !url.hostname ||
    url.password ||
    (url.protocol === 'https:' && url.username) ||
    url.search ||
    url.hash
  )
    return invalid()
  // Validate before URL normalisation can erase traversal components.
  let parts: string[]
  try {
    parts = input
      .replace(/^[a-z]+:\/\/[^/]+\/?/, '')
      .split('/')
      .map(decodeURIComponent)
  } catch {
    return invalid()
  }
  if (
    parts.some(
      (part) =>
        part === '..' ||
        part === '.' ||
        /[\\/]/.test(part) ||
        Array.from(part).some((char) => char.charCodeAt(0) <= 0x1f)
    )
  )
    return invalid()
  const tree = parts.indexOf('tree', 2)
  if (tree < 0) return { url: input, rest: '' }
  const ref = parts[tree + 1]
  if (!ref || ref.startsWith('-')) return invalid()
  return {
    url: `${url.protocol}//${url.username ? url.username + '@' : ''}${url.host}/${parts.slice(0, parts[tree - 1] === '-' ? tree - 1 : tree).join('/')}`,
    rest: parts
      .slice(tree + 1)
      .join('/')
      .replace(/\/+$/, '')
  }
}

export function resolveTreeRef(
  lsRemoteOutput: string,
  rest: string
): { ref: string; subpath: string } | undefined {
  const ref = splitLines(lsRemoteOutput)
    .map((line) => line.match(/^[^\s]+\s+refs\/(?:heads|tags)\/(.+)$/)?.[1])
    .filter(
      (name): name is string => name !== undefined && (rest === name || rest.startsWith(name + '/'))
    )
    .sort((a, b) => b.length - a.length)[0]
  return ref ? { ref, subpath: rest.slice(ref.length).replace(/^\/+|\/+$/g, '') } : undefined
}

export function gitStderr(error: unknown): string {
  if (error === null || typeof error !== 'object') return ''
  const stderr = 'stderr' in error ? error.stderr : undefined
  return typeof stderr === 'string' || Buffer.isBuffer(stderr) ? stderr.toString() : ''
}

export function skillGitErrorKey(
  error: unknown
): 'skills.gitTimeout' | 'skills.gitHostKey' | 'skills.gitAuth' | 'skills.gitFailed' {
  if (error === null || typeof error !== 'object') return 'skills.gitFailed'
  if ('killed' in error && error.killed) return 'skills.gitTimeout'
  const text = gitStderr(error)
  if (/Host key verification failed/i.test(text)) return 'skills.gitHostKey'
  if (
    /Authentication failed|Permission denied|could not read Username|terminal prompts disabled/i.test(
      text
    )
  )
    return 'skills.gitAuth'
  return 'skills.gitFailed'
}

// Git for Windows starts a #! script through its own sh, and takes '/' in its path.
export function skillGitEnv(
  baseEnv: NodeJS.ProcessEnv,
  platform: Platform,
  noPrompt: string
): NodeJS.ProcessEnv {
  const askPass = platform === 'windows' ? shPath(noPrompt, platform) : '/usr/bin/false'
  return {
    ...baseEnv,
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: askPass,
    SSH_ASKPASS: askPass,
    GIT_SSH_COMMAND: `${baseEnv['GIT_SSH_COMMAND'] ?? 'ssh'} -o BatchMode=yes -o StrictHostKeyChecking=yes`
  }
}

export function remoteVersion(lsRemoteOutput: string, ref: string): string | null {
  const refs = new Map(
    splitLines(lsRemoteOutput.trim()).map((line) => {
      const [hash, name] = line.split(/\s+/)
      return [name ?? '', hash ?? ''] as const
    })
  )
  const version =
    refs.get(`refs/heads/${ref}`) ??
    refs.get(`refs/tags/${ref}^{}`) ??
    refs.get(`refs/tags/${ref}`) ??
    refs.get('HEAD') ??
    ''
  return /^[a-f0-9]{40,64}$/.test(version) ? version : null
}

// A typed location is parsed here; a stored source already names its ref and subpath.
export async function withGitSkills<T>(
  location: string | { url: string; ref: string; subpath: string },
  baseEnv: NodeJS.ProcessEnv,
  work: (folder: string, source: Extract<SkillSource, { kind: 'git' }>) => Promise<T>,
  run: GitSkillRunner = runGit,
  signal?: AbortSignal
): Promise<T> {
  const parsed = typeof location === 'string' ? parseSkillGitUrl(location) : location
  if (typeof location !== 'string') parseSkillGitUrl(location.url)
  const env = skillGitEnv(baseEnv, systemPlatform, paths.noPrompt())
  return withTempDir(tmpdir(), 'moly-skill-git-', async (temp) => {
    const repo = join(temp, 'repo')
    const git = async (args: string[]): Promise<string> => {
      try {
        return await run(args, { cwd: temp, env, timeout: 60000, signal })
      } catch (error) {
        // Git errors may contain credentials in stderr and must not be retained as causes.
        throw new LocalizedError(skillGitErrorKey(error))
      }
    }
    const rest = 'rest' in parsed ? parsed.rest : ''
    const prefixes = rest.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/'))
    const resolved =
      'ref' in parsed
        ? parsed
        : rest
          ? resolveTreeRef(
              await git([
                'ls-remote',
                '--heads',
                '--tags',
                '--refs',
                '--',
                parsed.url,
                ...prefixes
              ]),
              rest
            )
          : { ref: '', subpath: '' }
    if (!resolved) throw new LocalizedError('skills.gitTreeRefMissing', { ref: rest })
    const { ref, subpath } = resolved
    await git([
      '-c',
      'protocol.file.allow=never',
      'clone',
      '--depth',
      '1',
      '--no-recurse-submodules',
      ...(ref ? ['--branch', ref] : []),
      '--',
      parsed.url,
      repo
    ])
    const commit = (await git(['-C', repo, 'rev-parse', 'HEAD'])).trim()
    const folder = await realWithin(join(repo, subpath), repo)
    if (folder === null) throw new LocalizedError('skills.gitUrlInvalid')
    return work(folder, { kind: 'git', url: parsed.url, ref, subpath, commit })
  })
}
