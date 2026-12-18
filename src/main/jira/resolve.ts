import { z } from 'zod'
import { tEnglish } from '../../renderer/src/strings/t'
import type { JiraClient } from './api'

export const NAME_MAX = 255
const NAMES_SHOWN = 20
const USERS_SHOWN = 10

const sameName = (a: string, b: string): boolean =>
  a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0

const listed = (names: string[]): string =>
  names.length === 0
    ? '-'
    : names.slice(0, NAMES_SHOWN).join(', ') +
      (names.length > NAMES_SHOWN ? tEnglish('jira.tools.andMore') : '')

const transitions = z.object({
  transitions: z.array(
    z.object({ id: z.string(), name: z.string(), to: z.object({ name: z.string() }) })
  )
})

// Transition names belong to each workflow; a target status name is accepted as well.
export async function resolveTransition(
  client: JiraClient,
  key: string,
  status: string
): Promise<string> {
  const reply = await client('GET', `/issue/${key}/transitions`, undefined, transitions)
  const shown = reply.transitions.map(({ name, to }) => `${name} (to ${to.name})`)
  const byName = reply.transitions.filter(({ name }) => sameName(name, status))
  const matches = byName.length
    ? byName
    : reply.transitions.filter(({ to }) => sameName(to.name, status))
  if (matches.length === 1) return matches[0].id
  throw new Error(
    tEnglish(matches.length ? 'jira.tools.ambiguousTransition' : 'jira.tools.unknownTransition', {
      name: status,
      issue: key,
      names: listed(matches.length ? matches.map(({ name }) => name) : shown)
    })
  )
}

const users = z.array(
  z.object({
    accountId: z.string(),
    displayName: z.string(),
    emailAddress: z.string().optional(),
    active: z.boolean().default(true)
  })
)

const person = ({ displayName, emailAddress }: z.output<typeof users>[number]): string =>
  emailAddress ? `${displayName} <${emailAddress}>` : displayName

// me and none are keywords; anything else must be the exact name or email of one assignable
// person. Jira often hides emails, so an email that finds one person alone is taken as theirs.
export async function resolveAssignee(
  client: JiraClient,
  value: string,
  scope: { issue: string } | { project: string }
): Promise<string | null> {
  const word = value.toLowerCase()
  if (word === 'none') return null
  if (word === 'me')
    return (await client('GET', '/myself', undefined, z.object({ accountId: z.string() })))
      .accountId
  const query = new URLSearchParams({
    query: value,
    maxResults: String(USERS_SHOWN),
    ...('issue' in scope ? { issueKey: scope.issue } : { project: scope.project })
  })
  const found = (await client('GET', `/user/assignable/search?${query}`, undefined, users)).filter(
    ({ active }) => active
  )
  const exact = found.filter(
    ({ displayName, emailAddress }) =>
      sameName(displayName, value) || (emailAddress !== undefined && sameName(emailAddress, value))
  )
  const people = exact.length || !value.includes('@') ? exact : found
  if (people.length === 1) return people[0].accountId
  if (people.length === 0)
    throw new Error(
      tEnglish('jira.tools.unknownUser', {
        name: value,
        matches: found.map(person).join('; ') || '-'
      })
    )
  throw new Error(
    tEnglish('jira.tools.ambiguousUser', { name: value, matches: people.map(person).join('; ') })
  )
}

const priorities = z.object({ values: z.array(z.object({ id: z.string(), name: z.string() })) })

export async function resolvePriority(client: JiraClient, name: string): Promise<string> {
  const reply = await client('GET', '/priority/search?maxResults=100', undefined, priorities)
  const match = reply.values.find((priority) => sameName(priority.name, name))
  if (match) return match.id
  throw new Error(
    tEnglish('jira.tools.unknownPriority', {
      name,
      names: listed(reply.values.map((priority) => priority.name))
    })
  )
}

const linkTypes = z.object({
  issueLinkTypes: z.array(
    z.object({ id: z.string(), name: z.string(), inward: z.string(), outward: z.string() })
  )
})

export async function resolveLinkType(
  client: JiraClient,
  name: string
): Promise<{ id: string; outward: string }> {
  const reply = await client('GET', '/issueLinkType', undefined, linkTypes)
  const match = reply.issueLinkTypes.find((type) => sameName(type.name, name))
  if (match) return { id: match.id, outward: match.outward }
  throw new Error(
    tEnglish('jira.tools.unknownLinkType', {
      name,
      names: listed(reply.issueLinkTypes.map(({ name, outward }) => `${name} (${outward})`))
    })
  )
}
