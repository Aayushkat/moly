import { z } from 'zod'
import { tEnglish } from '../../renderer/src/strings/t'
import { LINEAR_UUID } from '../../shared/linear'
import type { LinearClient } from './api'

export type Resolved = { id: string } | { ids: string[] }

export const NAME_MAX = 100
const NAMES_SHOWN = 10

type Filter = Record<string, unknown>

interface Kind {
  word: 'kindTeam' | 'kindStatus' | 'kindLabel' | 'kindProject' | 'kindUser'
  connection: string
  filterType: string
  shown: string
  scope: string
  scopeOf: z.ZodType<string>
  where: (match: Filter, team?: string) => Filter
}

interface Match {
  id: string
  scope: string
}

const equals = (text: string): Filter => ({ eqIgnoreCase: text })
const contains = (text: string): Filter => ({ containsIgnoreCase: text })
const teamIs = (team: string): Filter =>
  LINEAR_UUID.test(team) ? { id: { eq: team } } : { key: equals(team) }
const inTeam = (team?: string): Filter => (team ? { team: teamIs(team) } : {})

const teamKey = z
  .object({ key: z.string() })
  .nullable()
  .transform((team) => team?.key ?? tEnglish('linear.tools.scopeWorkspace'))

const TEAM: Kind = {
  word: 'kindTeam',
  connection: 'teams',
  filterType: 'TeamFilter',
  shown: 'key',
  scope: 'name',
  scopeOf: z.string(),
  where: (match) => ({ key: match })
}

const STATUS: Kind = {
  word: 'kindStatus',
  connection: 'workflowStates',
  filterType: 'WorkflowStateFilter',
  shown: 'name',
  scope: 'team { key }',
  scopeOf: teamKey,
  where: (match, team) => ({ name: match, ...inTeam(team) })
}

const labelScope = (team?: string): Filter =>
  team ? { or: [{ team: teamIs(team) }, { team: { null: true } }] } : {}

const LABEL: Kind = {
  word: 'kindLabel',
  connection: 'issueLabels',
  filterType: 'IssueLabelFilter',
  shown: 'name',
  scope: 'team { key }',
  scopeOf: teamKey,
  where: (match, team) => ({ name: match, ...labelScope(team) })
}

const PROJECT: Kind = {
  word: 'kindProject',
  connection: 'projects',
  filterType: 'ProjectFilter',
  shown: 'name',
  scope: `teams(first: ${NAMES_SHOWN}) { nodes { key } }`,
  scopeOf: z
    .object({ nodes: z.array(z.object({ key: z.string() })) })
    .transform(({ nodes }) => nodes.map(({ key }) => key).join(', ')),
  where: (match) => ({ name: match })
}

const USER: Kind = {
  word: 'kindUser',
  connection: 'users',
  filterType: 'UserFilter',
  shown: 'name',
  scope: 'email',
  scopeOf: z.string(),
  where: (match) => ({
    active: { eq: true },
    or: [{ email: match }, { displayName: match }, { name: match }]
  })
}

const KINDS = { team: TEAM, status: STATUS, label: LABEL, project: PROJECT, user: USER }
export type NameKind = keyof typeof KINDS

const lookupReply = <T extends z.ZodType>(
  node: T
): z.ZodObject<{
  result: z.ZodObject<{
    nodes: z.ZodArray<T>
    pageInfo: z.ZodObject<{ hasNextPage: z.ZodBoolean }>
  }>
}> =>
  z.object({
    result: z.object({ nodes: z.array(node), pageInfo: z.object({ hasNextPage: z.boolean() }) })
  })

const lookupQuery = (kind: Kind, fields: string): string =>
  `query Resolve($filter: ${kind.filterType}) {
      result: ${kind.connection}(filter: $filter, first: ${NAMES_SHOWN}, includeArchived: false) {
        nodes { ${fields} }
        pageInfo { hasNextPage }
      }
    }`

async function unknownName(
  client: LinearClient,
  kind: Kind,
  name: string,
  team?: string
): Promise<Error> {
  const lookup = async (
    text: string
  ): Promise<{ nodes: { shown: string }[]; pageInfo: { hasNextPage: boolean } }> =>
    (
      await client(
        lookupQuery(kind, `shown: ${kind.shown}`),
        { filter: kind.where(contains(text), team) },
        lookupReply(z.object({ shown: z.string() }))
      )
    ).result
  let { nodes, pageInfo } = await lookup(name)
  if (nodes.length === 0) ({ nodes, pageInfo } = await lookup(''))
  const more = pageInfo.hasNextPage ? tEnglish('linear.tools.andMore') : ''
  return new Error(
    tEnglish('linear.tools.unknownName', {
      kind: tEnglish(`linear.tools.${kind.word}`),
      name,
      names: nodes.map(({ shown }) => shown).join(', ') + more
    })
  )
}

async function matching(
  client: LinearClient,
  kind: Kind,
  name: string,
  team?: string
): Promise<{ id: string } | { matches: Match[] }> {
  if (LINEAR_UUID.test(name)) return { id: name }
  const { result } = await client(
    lookupQuery(kind, `id scope: ${kind.scope}`),
    { filter: kind.where(equals(name), team) },
    lookupReply(z.object({ id: z.string(), scope: kind.scopeOf }))
  )
  if (result.nodes.length === 1) return { id: result.nodes[0].id }
  if (result.nodes.length > 1) return { matches: result.nodes }
  throw await unknownName(client, kind, name, team)
}

export async function resolveName(
  client: LinearClient,
  kindName: NameKind,
  name: string,
  team?: string
): Promise<Resolved> {
  const found = await matching(client, KINDS[kindName], name, team)
  return 'id' in found ? found : { ids: found.matches.map(({ id }) => id) }
}

export async function resolveOne(
  client: LinearClient,
  kindName: NameKind,
  nameOrId: string,
  team?: string
): Promise<string> {
  const kind = KINDS[kindName]
  const found = await matching(client, kind, nameOrId, team)
  if ('id' in found) return found.id
  throw new Error(
    tEnglish('linear.tools.ambiguousName', {
      kind: tEnglish(`linear.tools.${kind.word}`),
      name: nameOrId,
      matches: found.matches.map(({ id, scope }) => `${id} (${scope})`).join('; ')
    })
  )
}

export function keywordOf(value: string): 'none' | 'me' | undefined {
  const word = value.toLowerCase()
  return word === 'none' || word === 'me' ? word : undefined
}

async function viewerId(client: LinearClient): Promise<string> {
  const { viewer } = await client(
    `query Viewer { viewer { id } }`,
    {},
    z.object({ viewer: z.object({ id: z.string() }) })
  )
  return viewer.id
}

export async function resolveAssignee(
  client: LinearClient,
  value: string
): Promise<Resolved | 'none'> {
  const keyword = keywordOf(value)
  if (keyword === 'none') return 'none'
  if (keyword === 'me') return { id: await viewerId(client) }
  return resolveName(client, 'user', value)
}

export async function resolveOneAssignee(
  client: LinearClient,
  value: string
): Promise<string | null> {
  const keyword = keywordOf(value)
  if (keyword === 'none') return null
  if (keyword === 'me') return viewerId(client)
  return resolveOne(client, 'user', value)
}
