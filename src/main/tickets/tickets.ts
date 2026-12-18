import { spaceLinearAccount } from '../../shared/linear'
import type { LinearCredential } from '../linear/credentials'
import { readLinearCredential } from '../linear/credentials'
import type {
  CreateSessionOptions,
  TicketTaskInput,
  AppState,
  Ticket,
  TicketList,
  Task,
  Session
} from '../../shared/types'
import type { SessionManager } from '../agents/session-manager'
import type { StateStore } from '../store'
import { byId } from '../../shared/by-id'
import { readSecret } from '../secrets/owned'
import { t, tEnglish } from '../../renderer/src/strings/t'
import { LocalizedError } from '../../shared/localized-error'
import type { LinearAccount } from '../../shared/types'
import { LinearKeyRejected } from '../linear/api'
import { listLinearTickets } from './linear'
import { listGithubTickets, GithubUnavailable } from './github'
import { jiraListError, listSpaceJiraTickets } from './jira'
import { spaceJiraAccount } from '../../shared/jira'
export const MAX_TICKET_BODY = 20_000

export function linearAccountFor(state: AppState, projectId: string): LinearAccount | null {
  const project = byId(state.projects, projectId, 'project')
  return spaceLinearAccount(state, project.spaceId)
}
export async function withProjectLinearCredential<T>(
  state: AppState,
  projectId: string,
  read: typeof readSecret = readSecret,
  run: (key: LinearCredential) => Promise<T>
): Promise<T> {
  const account = linearAccountFor(state, projectId)
  if (!account) throw new LocalizedError('linear.tools.noKey')
  const key = await readLinearCredential(account.secretRef, read).catch(() => {
    throw new LocalizedError('linear.tools.keyUnreadable')
  })
  if (!key) throw new LocalizedError('linear.tools.noKey')
  return run(key)
}
export function ticketPrompt(ticket: Ticket): string {
  const escape = (text: string): string => text.replace(/<\s*\/\s*ticket\b/gi, '<\\/ticket')
  const points = Array.from(ticket.body)
  const body =
    points.slice(0, MAX_TICKET_BODY).join('') +
    (points.length > MAX_TICKET_BODY ? `\n${tEnglish('tickets.truncated')}` : '')
  return `${tEnglish('tickets.untrusted', { provider: tEnglish(`tickets.${ticket.provider}`) })}\n\n<ticket>\n${tEnglish('tickets.heading', { id: escape(ticket.id), title: escape(ticket.title) })}\n${escape(ticket.url)}\n\n${escape(body)}\n</ticket>`
}
export interface TicketDeps {
  store: StateStore
  sessions: SessionManager
  gitEnv: (projectId: string) => Promise<NodeJS.ProcessEnv>
  readSecret?: typeof readSecret
  linearEndpoint?: string
  jiraFetch?: typeof fetch
}
export async function listTickets(
  d: TicketDeps,
  projectId: string,
  o: { allGithub?: boolean; githubOnly?: boolean } = {}
): Promise<TicketList[]> {
  const state = d.store.get()
  const project = byId(state.projects, projectId, 'project')
  const linear = async (): Promise<TicketList> => {
    const account = linearAccountFor(state, projectId)
    if (!account) return { provider: 'linear', tickets: [], error: t('tickets.noLinear') }
    try {
      return {
        provider: 'linear',
        tickets: await withProjectLinearCredential(state, projectId, d.readSecret, (key) =>
          listLinearTickets(key, { endpoint: d.linearEndpoint })
        ),
        error: null
      }
    } catch (error) {
      return {
        provider: 'linear',
        tickets: [],
        error:
          error instanceof LinearKeyRejected
            ? t('tickets.rejected', { server: account.label })
            : t('tickets.linearFailed')
      }
    }
  }
  const github = async (): Promise<TicketList> => {
    try {
      return {
        provider: 'github',
        tickets: await listGithubTickets(project.repoPath, await d.gitEnv(projectId), {
          all: o.allGithub
        }),
        error: null
      }
    } catch (error) {
      if (!(error instanceof GithubUnavailable))
        console.error('Listing GitHub issues failed', error)
      return {
        provider: 'github',
        tickets: [],
        error: error instanceof GithubUnavailable ? error.message : t('tickets.githubFailed')
      }
    }
  }
  const jira = async (): Promise<TicketList | null> => {
    const account = spaceJiraAccount(state, project.spaceId)
    if (!account) return null
    try {
      return {
        provider: 'jira',
        tickets: await listSpaceJiraTickets(
          account,
          byId(state.spaces, project.spaceId, 'space').jiraFilter,
          { readSecret: d.readSecret, fetchImpl: d.jiraFetch }
        ),
        error: null
      }
    } catch (error) {
      return { provider: 'jira', tickets: [], error: jiraListError(error, account.label) }
    }
  }
  if (o.githubOnly) return [await github()]
  const lists = await Promise.all([linear(), github(), jira()])
  return lists.filter((list) => list !== null)
}
export async function createTaskFromTicket(
  d: TicketDeps,
  i: TicketTaskInput,
  options: CreateSessionOptions = {}
): Promise<{ task: Task; session: Session }> {
  const { provider, id, title, url } = i.ticket
  const created = await d.sessions.createTask(
    {
      projectId: i.projectId,
      title,
      agent: i.agent,
      ticket: { provider, id, title, url }
    },
    options
  )
  await d.sessions.sendPrompt(created.session.id, ticketPrompt(i.ticket))
  return created
}
