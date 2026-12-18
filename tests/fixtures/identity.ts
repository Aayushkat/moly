// The one person tests use wherever a name, email, login, workspace or home is needed, so that no
// real one ever lands in a test.
export const IDENTITY = {
  name: 'Test User',
  firstName: 'Test',
  email: 'test.user@example.test',
  github: { owner: 'octo-org', repo: 'sample-repo' },
  linearWorkspace: 'acme',
  macHome: '/Users/test',
  accountEmail: 'claude.one@example.test'
} as const
