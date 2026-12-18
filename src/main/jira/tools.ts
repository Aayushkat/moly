import { z } from 'zod'
import { tEnglish } from '../../renderer/src/strings/t'
import { callerTask, type MolylabContext, type MolylabMcp } from '../comms/molylab-mcp'
import { readSecret } from '../secrets/owned'
import type { StateStore } from '../store'
import {
  JiraBusy,
  JiraForbidden,
  JiraKeyRejected,
  JiraNotFound,
  JiraRefused,
  JiraUnavailable,
  JiraWriteUnknown,
  jiraClient,
  type JiraClient
} from './api'
import { DUPLICATE_WINDOW_MS } from '../comms/guard'
import {
  JiraStatusNotChanged,
  commentJiraIssue,
  commentShape,
  createJiraIssue,
  createShape,
  linkJiraIssues,
  linkShape,
  updateJiraIssue,
  updateShape
} from './changes'
import { withProjectJiraCredential } from './credentials'
import { FIND_MAX, findJiraIssues, findShape, jiraIssueKey, readJiraIssue } from './issues'

const CALL_DEADLINE_MS = 40_000

function toolError(error: unknown): unknown {
  if (error instanceof JiraStatusNotChanged) {
    const reason = toolError(error.reason)
    return new Error(
      tEnglish('jira.tools.statusNotChanged', {
        message: reason instanceof Error ? reason.message : String(reason)
      })
    )
  }
  if (error instanceof JiraKeyRejected) return new Error(tEnglish('jira.tools.keyRejected'))
  if (error instanceof JiraForbidden) return new Error(tEnglish('jira.tools.forbidden'))
  if (error instanceof JiraNotFound) return new Error(tEnglish('jira.tools.notFound'))
  if (error instanceof JiraBusy) return new Error(tEnglish('jira.tools.busy'))
  if (error instanceof JiraRefused)
    return new Error(tEnglish('jira.tools.refused', { message: error.message }))
  if (error instanceof JiraUnavailable) return new Error(tEnglish('jira.tools.unavailable'))
  if (error instanceof JiraWriteUnknown) return new Error(tEnglish('jira.tools.writeUnknown'))
  return error
}

export function registerJiraTools(
  mcp: Pick<MolylabMcp, 'registerTool'>,
  deps: { store: Pick<StateStore, 'get'>; readSecret?: typeof readSecret; fetchImpl?: typeof fetch }
): void {
  const available = (ctx: MolylabContext): boolean => ctx.jira
  const withClient = async <T>(
    ctx: MolylabContext,
    run: (client: JiraClient, site: string) => Promise<T>
  ): Promise<T> => {
    const signal = AbortSignal.timeout(CALL_DEADLINE_MS)
    try {
      const state = deps.store.get()
      const projectId = callerTask(state, ctx)?.projectId
      if (!projectId) throw new Error(tEnglish('jira.tools.noKey'))
      return await withProjectJiraCredential(
        state,
        projectId,
        ({ site, email, token }) =>
          run(jiraClient(site, email, token, { signal, fetchImpl: deps.fetchImpl }), site),
        deps.readSecret
      )
    } catch (error) {
      throw toolError(error)
    }
  }
  mcp.registerTool(
    'jira_read_issue',
    {
      issue: z.string().min(1).max(500),
      descriptionFrom: z.number().int().min(0).optional(),
      commentsFrom: z.number().int().min(0).optional()
    },
    (ctx, { issue, ...part }) =>
      withClient(ctx, (client, site) =>
        readJiraIssue(client, site, jiraIssueKey(issue, site), part)
      ),
    tEnglish('jira.tools.readDescription'),
    { available, access: 'read', area: 'jira' }
  )
  mcp.registerTool(
    'jira_find_issues',
    findShape,
    (ctx, input) => withClient(ctx, (client, site) => findJiraIssues(client, site, input)),
    tEnglish('jira.tools.findDescription', { max: FIND_MAX }),
    { available, access: 'read', area: 'jira' }
  )
  const minutes = DUPLICATE_WINDOW_MS / 60_000
  mcp.registerTool(
    'jira_create_issue',
    createShape,
    (ctx, input) => withClient(ctx, (client, site) => createJiraIssue(client, site, input)),
    tEnglish('jira.tools.createDescription', { minutes }),
    { available, access: 'write', area: 'jira', repeat: true }
  )
  mcp.registerTool(
    'jira_update_issue',
    updateShape,
    (ctx, input) => withClient(ctx, (client, site) => updateJiraIssue(client, site, input)),
    tEnglish('jira.tools.updateDescription'),
    { available, access: 'write', area: 'jira' }
  )
  mcp.registerTool(
    'jira_comment',
    commentShape,
    (ctx, input) => withClient(ctx, (client, site) => commentJiraIssue(client, site, input)),
    tEnglish('jira.tools.commentDescription', { minutes }),
    { available, access: 'write', area: 'jira', repeat: true }
  )
  mcp.registerTool(
    'jira_link_issues',
    linkShape,
    (ctx, input) => withClient(ctx, (client, site) => linkJiraIssues(client, site, input)),
    tEnglish('jira.tools.linkDescription'),
    { available, access: 'write', area: 'jira' }
  )
}
