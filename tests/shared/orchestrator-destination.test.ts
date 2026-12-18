import { expect, it } from 'vitest'
import { workDestination } from '../../src/shared/orchestrator/destination'
import { IDENTITY } from '../fixtures/identity'

const folder = '~/projects/molylab'
const REPO = `${IDENTITY.github.owner}/${IDENTITY.github.repo}`

it('keeps work on this Mac when the project has no GitHub origin', () => {
  expect(workDestination({ origin: null, account: 'octo', folder })).toEqual({
    kind: 'this-mac',
    folder
  })
  expect(workDestination({ origin: 'git@gitlab.com:o/r.git', account: 'octo', folder })).toEqual({
    kind: 'this-mac',
    folder
  })
  expect(workDestination({ origin: 'https://github.com/owner', account: 'octo', folder })).toEqual({
    kind: 'this-mac',
    folder
  })
})

it('names the GitHub project and the space account when both are there', () => {
  expect(
    workDestination({ origin: `git@github.com:${REPO}.git`, account: 'octo', folder })
  ).toEqual({ kind: 'github', folder, repo: REPO, account: 'octo' })
})

it('shows a GitHub project with no account in the space as not connected', () => {
  expect(workDestination({ origin: `https://github.com/${REPO}`, account: null, folder })).toEqual({
    kind: 'github-not-connected',
    folder,
    repo: REPO
  })
})

it.each([
  ['git@github.com:owner/repo.git', 'owner/repo'],
  ['github.com:owner/repo', 'owner/repo'],
  ['https://github.com/owner/repo.git/', 'owner/repo'],
  ['ssh://git@github.com/owner/repo.git', 'owner/repo']
])('reads owner/repo from %s', (origin, repo) => {
  expect(workDestination({ origin, account: 'octo', folder })).toMatchObject({ repo })
})
