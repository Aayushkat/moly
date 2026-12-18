import type { LinearCredential } from './credentials'
import { z } from 'zod'
import type { TicketRef } from '../../shared/types'
import { tEnglish } from '../../renderer/src/strings/t'
import { callerTask, type MolylabContext, type MolylabMcp } from '../comms/molylab-mcp'
import { WithImages, type CommandAccess, type ToolImage } from '../comms/command-registry'
import { readSecret } from '../secrets/owned'
import type { StateStore } from '../store'
import { withProjectLinearCredential } from '../tickets/tickets'
import {
  LinearBusy,
  LinearForbidden,
  LinearKeyRejected,
  LinearRefused,
  type LinearClient,
  LinearUnavailable,
  LinearWriteUnknown,
  linearClient
} from './api'
import {
  addComment,
  attachLink,
  attachShape,
  commentShape,
  createIssue,
  createShape,
  deleteComment,
  deleteCommentShape,
  editComment,
  editCommentShape,
  relateIssues,
  relateShape,
  unrelateIssues,
  updateIssue,
  updateShape
} from './changes'
import { type IssueView, findIssues, issueRef, readFullIssue, readIssue } from './issues'
import { MAX_READ_IMAGE_BYTES, MAX_READ_IMAGES, fetchLinearImage, keepWithinBudget } from './media'
import { NAME_MAX } from './resolve'
import { readTeam } from './team'
import { DUPLICATE_WINDOW_MS } from '../comms/guard'

export const LINEAR_CALL_DEADLINE_MS = 40_000

function toolError(error: unknown): unknown {
  if (error instanceof LinearKeyRejected) return new Error(tEnglish('linear.tools.keyRejected'))
  if (error instanceof LinearForbidden)
    return new Error(
      error.message
        ? tEnglish('linear.tools.forbidden', { message: error.message })
        : tEnglish('linear.tools.forbiddenBare')
    )
  if (error instanceof LinearBusy) return new Error(tEnglish('linear.tools.busy'))
  if (error instanceof LinearRefused)
    return new Error(tEnglish('linear.tools.refused', { message: error.message }))
  if (error instanceof LinearUnavailable) return new Error(tEnglish('linear.tools.unavailable'))
  if (error instanceof LinearWriteUnknown) return new Error(tEnglish('linear.tools.writeUnknown'))
  return error
}

async function showImages(
  view: IssueView,
  key: LinearCredential,
  o: { signal: AbortSignal; fetchImpl?: typeof fetch }
): Promise<WithImages> {
  const fetched = await Promise.all(
    view.images
      .slice(0, MAX_READ_IMAGES)
      .map(({ url }) => fetchLinearImage(key, url, o).catch((error: Error) => error))
  )
  if (o.signal.aborted) throw new LinearUnavailable()
  const verdicts = keepWithinBudget(fetched, MAX_READ_IMAGE_BYTES)
  const shown: ToolImage[] = []
  const images = view.images.map((image, i) => {
    if (i >= fetched.length)
      return { ...image, shown: false, reason: tEnglish('linear.tools.imageOverBudget') }
    const result = fetched[i]
    const { kept, reason } = verdicts[i]
    if (!kept || result instanceof Error) return { ...image, shown: false, reason }
    shown.push(result)
    return { ...image, shown: true }
  })
  return new WithImages({ ...view, images }, shown)
}

// The ticket a Linear key or link names, read with the project's Linear connection.
export async function readLinearTicket(
  deps: {
    store: Pick<StateStore, 'get'>
    readSecret?: typeof readSecret
    fetchImpl?: typeof fetch
  },
  projectId: string,
  issue: string
): Promise<TicketRef> {
  const ref = issueRef(issue)
  const signal = AbortSignal.timeout(LINEAR_CALL_DEADLINE_MS)
  try {
    const read = await withProjectLinearCredential(
      deps.store.get(),
      projectId,
      deps.readSecret,
      (key) => readFullIssue(linearClient(key, { signal, fetchImpl: deps.fetchImpl }), ref)
    )
    return { provider: 'linear', id: read.id, title: read.title, url: read.url }
  } catch (error) {
    throw toolError(error)
  }
}

const FIND_MAX = 50
const FIND_DEFAULT = 20
const FIND_QUERY_MAX = 200
const FIND_CURSOR_MAX = 500
const nameFilter = z.string().min(1).max(NAME_MAX).optional()

export function registerLinearTools(
  mcp: Pick<MolylabMcp, 'registerTool'>,
  deps: { store: StateStore; readSecret?: typeof readSecret; fetchImpl?: typeof fetch }
): void {
  const available = (ctx: MolylabContext): boolean => ctx.linear
  const withKey = async <T>(
    ctx: MolylabContext,
    run: (key: LinearCredential, signal: AbortSignal) => Promise<T>
  ): Promise<T> => {
    const deadline = new AbortController()
    const timer = setTimeout(() => deadline.abort(), LINEAR_CALL_DEADLINE_MS)
    try {
      const state = deps.store.get()
      const task = callerTask(state, ctx)
      if (!task) throw new Error(tEnglish('linear.tools.noKey'))
      return await withProjectLinearCredential(state, task.projectId, deps.readSecret, (key) =>
        run(key, deadline.signal)
      )
    } catch (error) {
      throw toolError(error)
    } finally {
      clearTimeout(timer)
    }
  }
  const registerLinearTool = <Shape extends z.ZodRawShape>(
    name: string,
    shape: Shape,
    run: (
      client: LinearClient,
      input: z.output<z.ZodObject<Shape>>,
      ctx: MolylabContext,
      signal: AbortSignal
    ) => Promise<unknown>,
    description: string,
    { access, repeat }: { access: CommandAccess; repeat?: boolean }
  ): void =>
    mcp.registerTool(
      name,
      shape,
      (ctx, input) =>
        withKey(ctx, (key, signal) =>
          run(linearClient(key, { signal, fetchImpl: deps.fetchImpl }), input, ctx, signal)
        ),
      description,
      { available, access, area: 'linear', repeat }
    )
  mcp.registerTool(
    'linear_read_issue',
    {
      issue: z.string(),
      descriptionFrom: z.number().int().min(0).optional(),
      commentsBefore: z.string().min(1).optional()
    },
    async (ctx, { issue, ...part }) => {
      const ref = issueRef(issue)
      return withKey(ctx, async (key, signal) => {
        const client = linearClient(key, { signal, fetchImpl: deps.fetchImpl })
        return showImages(await readIssue(client, ref, part), key, {
          signal,
          fetchImpl: deps.fetchImpl
        })
      })
    },
    tEnglish('linear.tools.readDescription', { images: MAX_READ_IMAGES }),
    { available, access: 'read', area: 'linear' }
  )
  mcp.registerTool(
    'linear_image',
    { url: z.string() },
    async (ctx, { url }) =>
      withKey(ctx, async (key, signal) => {
        const image = await fetchLinearImage(key, url, { signal, fetchImpl: deps.fetchImpl }).catch(
          (error: unknown) => {
            throw signal.aborted ? new LinearUnavailable() : error
          }
        )
        return new WithImages({ url }, [image])
      }),
    tEnglish('linear.tools.imageDescription'),
    { available, access: 'read', area: 'linear' }
  )
  registerLinearTool(
    'linear_team',
    { team: z.string().min(1).max(NAME_MAX) },
    readTeam,
    tEnglish('linear.tools.teamDescription'),
    { access: 'read' }
  )
  registerLinearTool(
    'linear_find_issues',
    {
      query: z.string().min(1).max(FIND_QUERY_MAX).optional(),
      team: nameFilter,
      assignee: nameFilter,
      status: nameFilter,
      label: nameFilter,
      project: nameFilter,
      includeDone: z.boolean().optional(),
      count: z.number().int().min(1).max(FIND_MAX).default(FIND_DEFAULT),
      cursor: z.string().min(1).max(FIND_CURSOR_MAX).optional()
    },
    findIssues,
    tEnglish('linear.tools.findDescription', { max: FIND_MAX }),
    { access: 'read' }
  )
  registerLinearTool(
    'linear_create_issue',
    createShape,
    createIssue,
    tEnglish('linear.tools.createDescription', { minutes: DUPLICATE_WINDOW_MS / 60_000 }),
    { access: 'write', repeat: true }
  )
  registerLinearTool(
    'linear_update_issue',
    updateShape,
    updateIssue,
    tEnglish('linear.tools.updateDescription'),
    { access: 'write' }
  )
  registerLinearTool(
    'linear_comment',
    commentShape,
    (client, input, ctx, signal) =>
      addComment(client, input, {
        worktree: callerTask(deps.store.get(), ctx)?.worktreePath ?? '',
        signal,
        fetchImpl: deps.fetchImpl
      }),
    tEnglish('linear.tools.commentDescription', { minutes: DUPLICATE_WINDOW_MS / 60_000 }),
    { access: 'write', repeat: true }
  )
  registerLinearTool(
    'linear_edit_comment',
    editCommentShape,
    editComment,
    tEnglish('linear.tools.editCommentDescription'),
    { access: 'write' }
  )
  registerLinearTool(
    'linear_delete_comment',
    deleteCommentShape,
    deleteComment,
    tEnglish('linear.tools.deleteCommentDescription'),
    { access: 'write' }
  )
  registerLinearTool(
    'linear_relate',
    relateShape,
    relateIssues,
    tEnglish('linear.tools.relateDescription'),
    { access: 'write' }
  )
  registerLinearTool(
    'linear_unrelate',
    relateShape,
    unrelateIssues,
    tEnglish('linear.tools.unrelateDescription'),
    { access: 'write' }
  )
  registerLinearTool(
    'linear_attach_link',
    attachShape,
    attachLink,
    tEnglish('linear.tools.attachDescription'),
    { access: 'write' }
  )
}
