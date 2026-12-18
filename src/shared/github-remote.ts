const SCP_LIKE = /^(?:[^@/:]+@)?github\.com:([^\s]+)$/i

function githubPath(remote: string): string | null {
  const scp = SCP_LIKE.exec(remote)
  if (scp) return scp[1] ?? null
  const url = URL.parse(remote)
  return url !== null &&
    ['https:', 'http:', 'ssh:', 'git:'].includes(url.protocol) &&
    url.hostname.toLowerCase() === 'github.com'
    ? url.pathname
    : null
}

export function githubRepo(remote: string): string | null {
  const [owner, repo] = (githubPath(remote) ?? '')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\.git$/i, '')
    .split('/')
  return owner && repo ? `${owner}/${repo}` : null
}

// A remote without both owner and repo is not one Moly can send work to.
export function isGithubRemote(remote: string): boolean {
  return githubRepo(remote) !== null
}
