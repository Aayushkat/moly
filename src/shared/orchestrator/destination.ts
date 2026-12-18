import { githubRepo } from '../github-remote'

export type WorkDestination =
  | { kind: 'this-mac'; folder: string }
  | { kind: 'github'; folder: string; repo: string; account: string }
  | { kind: 'github-not-connected'; folder: string; repo: string }

export function workDestination({
  origin,
  account,
  folder
}: {
  origin: string | null
  account: string | null
  folder: string
}): WorkDestination {
  const repo = origin === null ? null : githubRepo(origin)
  if (repo === null) return { kind: 'this-mac', folder }
  if (account === null) return { kind: 'github-not-connected', folder, repo }
  return { kind: 'github', folder, repo, account }
}
