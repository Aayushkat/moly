import { runFile } from '../process/spawn'
import { z } from 'zod'
import type { Ticket } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { gitRemotes } from '../git'
import { isGithubRemote } from '../../shared/github-remote'
import { splitLines } from '../../shared/lines'

export class GithubUnavailable extends Error {}

const issuesSchema = z.array(
  z.object({
    number: z.number().int().positive(),
    title: z.string(),
    body: z.string().nullable(),
    url: z.string(),
    updatedAt: z.string()
  })
)
// gh runs with the space's account only through GH_TOKEN; without it gh would use the Mac-wide
// active login.
export function hasGhToken(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env['GH_TOKEN'])
}

export const GH_EXEC = { timeout: 10_000, maxBuffer: 8 * 1024 * 1024 }

// The URLs in `git remote -v` output.
export function remoteUrls(remotes: string): string[] {
  return splitLines(remotes)
    .map((line) => line.trim().split(/\s+/)[1] ?? '')
    .filter(Boolean)
}

export async function listGithubTickets(
  repoPath: string,
  env: NodeJS.ProcessEnv,
  o: { all?: boolean } = {}
): Promise<Ticket[]> {
  const options = { cwd: repoPath, env, ...GH_EXEC }
  if (!remoteUrls(await gitRemotes(repoPath, env)).some(isGithubRemote))
    throw new GithubUnavailable(t('tickets.noGithub'))
  if (!hasGhToken(env)) throw new GithubUnavailable(t('tickets.noGithubLogin'))
  const args = [
    'issue',
    'list',
    '--state',
    'open',
    '--limit',
    '50',
    '--json',
    'number,title,body,url,updatedAt'
  ]
  const lists = await Promise.all(
    (o.all
      ? [[]]
      : [
          ['--assignee', '@me'],
          ['--author', '@me']
        ]
    ).map(async (filter) =>
      issuesSchema.parse(JSON.parse((await runFile('gh', [...args, ...filter], options)).stdout))
    )
  )
  return [...new Map(lists.flat().map((issue) => [issue.number, issue])).values()]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((issue) => ({
      provider: 'github',
      id: `#${issue.number}`,
      title: issue.title,
      body: issue.body ?? '',
      url: issue.url,
      state: t('tickets.open')
    }))
}
