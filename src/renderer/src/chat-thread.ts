import type { ContentBlock } from '@agentclientprotocol/sdk'
import type { ThreadMessageLike } from '@assistant-ui/react'
import type {
  AnswerImages,
  ChatItem,
  TurnOrigin,
  CompactProcess,
  CompactOutcome,
  ContinueReason,
  FolderAccess
} from '../../shared/types'
import type { UndoMergeRef } from './chat-lines'
import { textOf } from '../../shared/content'
import type { HiggsfieldMedia } from '../../shared/higgsfield'
import { hasChips } from '../../shared/image-chips'
import { sessionMessages } from './session-message'
import { toolResult } from './tool-result'
import { groupToolFailures } from './tool-title'
import { t, tEnglish } from './strings/t'

type Part = Exclude<ThreadMessageLike['content'], string>[number]
type ToolInput = NonNullable<Extract<Part, { type: 'tool-call' }>['args']>[string]
type ToolItem = Extract<ChatItem, { kind: 'tool' }>

export const MISSING_TOOL_RESULT = 'Claude ended the turn without returning a result for this tool.'

export const STEPS_TOOL_NAME = 'moly_steps'

export type ToolStep = Pick<ToolItem, 'id' | 'title' | 'startedAt' | 'completedAt' | 'toolName'> & {
  input?: ToolInput
  status: ToolArgs['status']
  output?: string
  images?: string[]
}

type ThoughtStep = { id: string; text: string }
export type StepsArgs = { steps: (ToolStep | ThoughtStep)[] }

export type ToolArgs = {
  title: string
  status: ToolItem['status'] | 'interrupted'
  toolName?: string | null
  input?: ToolInput
  startedAt?: string
  completedAt?: string
  count?: number
  durationMs?: number
}

type Role = ThreadMessageLike['role']

export function firstText({ content }: ThreadMessageLike): string {
  if (typeof content === 'string') return content.trim()
  for (const part of content) if (part.type === 'text' && part.text.trim()) return part.text.trim()
  return ''
}

// What the rail and the chat know of a folded block from its marker.
export interface FoldMarker {
  id: string
  // The calendar day of an orchestrator block.
  day?: string
  label: string
  events: number
  messages: number
  // How many messages follow the marker while the block is open.
  size: number
  first: string
  last: string
  from?: string
  to?: string
  merged: number
  stuck: number
}

export interface MessageMetadata {
  createdAt?: string
  // When the message began: the prompt's sending, or the reply's first thought, tool call or text.
  // Lines from outside the chat sort by it.
  startedAt?: string
  // Set on a line from outside the chat: when it happened.
  lineAt?: string
  undoMerge?: UndoMergeRef
  lineOutcome?: 'merged' | 'stuck'
  lineSessionId?: string
  durationMs?: number
  // The reply's turn, and whether the agent gave it the id a fork names.
  turnId?: string
  forkable?: boolean
  context?: boolean
  senders?: { label: string; id: string }[]
  origin?: TurnOrigin
  process?: CompactProcess
  compactOutcome?: CompactOutcome
  askedAbout?: string
  answerImages?: AnswerImages
  reason?: ContinueReason
  noticeText?: string
  stoppedTasks?: string[]
  signInAccountId?: string
  folderNotice?: { id: string; access: FolderAccess }
  fold?: FoldMarker
  foldOpen?: boolean
}

interface Group {
  id: string
  role: Role
  items: ChatItem[]
  compact?: boolean
  message?: ThreadMessageLike
}

// Item positions keep their groups across content updates. A structural replacement rebuilds
// the index; appends advance it without revisiting completed messages.
export function threadConverter(): (
  items: ChatItem[],
  hiddenItemId?: string
) => ThreadMessageLike[] {
  const parts = new WeakMap<ChatItem, Part[]>()
  const cachedParts = (item: ChatItem): Part[] => {
    let cached = parts.get(item)
    if (!cached) {
      cached = partsOf(item)
      parts.set(item, cached)
    }
    return cached
  }
  const blocks = new WeakMap<ChatItem, { items: ChatItem[]; parts: Part[] }>()
  const groupedParts = (items: ChatItem[]): Part[] => {
    const result: Part[] = []
    let folded: (ToolItem | Extract<ChatItem, { kind: 'agent' | 'thought' }>)[] = []
    const flush = (): void => {
      const first = folded[0]
      if (!first) return
      const cached = blocks.get(first)
      if (
        cached &&
        cached.items.length === folded.length &&
        folded.every((step, index) => step === cached.items[index])
      ) {
        result.push(...cached.parts)
      } else {
        const media = new Map<string, HiggsfieldMedia>()
        const args: StepsArgs = {
          steps: folded.map((step) => {
            if (step.kind !== 'tool') return { id: step.id, text: textOf(step.content) }
            const { text, images } = toolResult(step.content, step.output, step.media)
            for (const item of step.media ?? []) media.set(item.url, item)
            const status = toolStatus(step)
            return {
              id: step.id,
              title: step.title,
              toolName: step.toolName,
              input: step.input as ToolInput,
              status,
              startedAt: step.startedAt,
              completedAt: step.completedAt,
              output:
                status === 'interrupted'
                  ? text.replace(MISSING_TOOL_RESULT, t('chat.toolInterrupted'))
                  : text,
              images
            }
          })
        }
        const parts: Part[] = [
          { type: 'tool-call', toolCallId: first.id, toolName: STEPS_TOOL_NAME, args },
          ...[...media.values()].map(mediaPart)
        ]
        blocks.set(first, { items: folded, parts })
        result.push(...parts)
      }
      folded = []
    }
    for (let index = 0; index < items.length; index++) {
      const item = items[index]
      if (item.kind === 'tool' && toolStatus(item) === 'failed') {
        flush()
        const failures = [item]
        let next = items[index + 1]
        while (next?.kind === 'tool' && toolStatus(next) === 'failed') {
          failures.push(next)
          index++
          next = items[index + 1]
        }
        const groups = groupToolFailures(
          failures.map((tool) => ({
            ...tool,
            item: tool,
            result: toolResult(tool.content, tool.output, tool.media).text
          }))
        )
        for (const group of groups) {
          const members = group.map(({ item }) => item)
          const first = members[0]
          const cached = blocks.get(first)
          if (
            cached &&
            cached.items.length === members.length &&
            members.every((tool, index) => tool === cached.items[index])
          ) {
            result.push(...cached.parts)
          } else {
            const parts = members.length === 1 ? cachedParts(first) : toolParts(first, members)
            blocks.set(first, { items: members, parts })
            result.push(...parts)
          }
        }
        continue
      }
      const foldable =
        (item.kind === 'tool' && toolStatus(item) !== 'failed') ||
        (item.kind === 'thought' && folded.length > 0)
      if (foldable) folded.push(item)
      else {
        flush()
        result.push(...cachedParts(item))
      }
    }
    flush()
    return result
  }
  let previouslyHidden: string | undefined
  let previous: ChatItem[] = []
  const groups = new Map<string, Group>()
  const positions: ({ group: Group; index: number } | undefined)[] = []
  const seenTurns = new Set<string>()
  const segments = new Map<string, string>()
  const compactTurns = new Set<string>()
  return (items, hiddenItemId) => {
    if (hiddenItemId !== previouslyHidden) {
      for (const group of groups.values())
        if (group.items.some((item) => item.id === hiddenItemId || item.id === previouslyHidden))
          group.message = undefined
      previouslyHidden = hiddenItemId
    }
    for (let i = 0; i < previous.length; i++) {
      const item: ChatItem | undefined = items[i]
      const old = previous[i]
      if (item === old) continue
      if (!item || item.id !== old.id || item.kind !== old.kind || item.turnId !== old.turnId) {
        previous = []
        groups.clear()
        positions.length = 0
        seenTurns.clear()
        segments.clear()
        compactTurns.clear()
        break
      }
      const position = positions[i]
      if (!position) continue
      position.group.items[position.index] = item
      position.group.message = undefined
    }
    const add = (item: ChatItem, id: string, role: Role): void => {
      let group = groups.get(id)
      if (!group) {
        group = { id, role, items: [] }
        if (role === 'assistant' && item.turnId && compactTurns.has(item.turnId)) {
          group.compact = true
        }
        groups.set(id, group)
      }
      positions.push({ group, index: group.items.length })
      group.items.push(item)
      group.message = undefined
    }
    for (let i = previous.length; i < items.length; i++) {
      const item = items[i]
      const messageId = nextMessageId(item, { seenTurns, segments })
      switch (item.kind) {
        case 'user':
          if (item.process === 'handover') compactTurns.add(item.turnId)
          add(item, messageId, item.origin === 'message' ? 'system' : 'user')
          if (item.process === 'handover') {
            positions.pop()
            add(item, `${item.turnId}:agent`, 'assistant')
          }
          break
        case 'agent':
        case 'thought':
        case 'tool':
          add(item, messageId, 'assistant')
          break
        case 'notice':
          add(item, item.id, 'system')
          break
        case 'turn-end': {
          if (groups.has(messageId) || compactTurns.has(item.turnId))
            add(item, messageId, 'assistant')
          else positions.push(undefined)
          break
        }
      }
    }
    previous = items
    const ordered = [...groups.values()]
    return ordered.map((group) => {
      if (group.message) return group.message
      const request = group.items.find((item) => item.kind === 'user')
      const head = group.role === 'system' ? group.items[0] : undefined
      const parts =
        head?.kind === 'notice'
          ? [head.text]
          : head?.kind === 'user'
            ? head.content.flatMap((block) => (block.type === 'text' ? [block.text] : []))
            : []
      const messages = sessionMessages(parts)
      const reply = group.items.findLast((item) => item.kind === 'agent')
      const turn = group.items.find((item) => item.kind !== 'notice')?.turnId
      const startedAt = group.items
        .flatMap((item) =>
          item.kind === 'tool'
            ? [item.startedAt]
            : item.kind !== 'notice' && item.kind !== 'turn-end' && item.createdAt
              ? [item.createdAt]
              : []
        )
        .sort()[0]
      const custom: MessageMetadata = {
        ...(reply?.kind === 'agent' && reply.createdAt
          ? { createdAt: reply.createdAt, durationMs: reply.durationMs }
          : {}),
        ...(group.role === 'assistant' && turn
          ? { turnId: turn, forkable: reply?.kind === 'agent' && reply.messageId !== undefined }
          : {}),
        startedAt,
        senders: messages.length > 0 ? messages.map(({ sender }) => sender) : undefined,
        context: request?.context,
        origin: request?.origin,
        process: request?.process,
        compactOutcome: request?.compactOutcome,
        askedAbout: request?.kind === 'user' ? askedAbout(textOf(request.content)) : undefined,
        reason: request?.kind === 'user' ? continueReason(request) : undefined,
        answerImages: request?.kind === 'user' ? request.answerImages : undefined,
        noticeText: head?.kind === 'notice' ? head.text : undefined,
        stoppedTasks: head?.kind === 'notice' ? head.tasks : undefined,
        signInAccountId: head?.kind === 'notice' ? head.signInAccountId : undefined,
        folderNotice:
          head?.kind === 'notice' && head.folderAccess
            ? { id: head.id, access: head.folderAccess }
            : undefined
      }
      const end = group.items.findLast((item) => item.kind === 'turn-end')
      if (group.compact && !custom.compactOutcome && end && end.stopReason !== 'end_turn')
        custom.compactOutcome = { status: end.stopReason === 'error' ? 'failed' : 'stopped' }
      group.message = {
        id: group.id,
        // The runtime throws on a system message with anything but one text part, and the throw
        // blanks the window: messages render as assistant, anything else joins into one text.
        role: messages.length > 0 ? 'assistant' : group.role,
        content:
          messages.length > 0
            ? messages.map(({ text }) => ({ type: 'text', text }))
            : group.role === 'system'
              ? [{ type: 'text', text: parts.join('\n\n') }]
              : groupedParts(
                  group.items.filter(
                    (item) => item.id !== hiddenItemId && (!group.compact || item.kind !== 'user')
                  )
                ),
        ...(custom.context ||
        custom.origin ||
        custom.process ||
        custom.senders ||
        custom.createdAt ||
        custom.turnId ||
        custom.startedAt ||
        custom.askedAbout ||
        custom.answerImages ||
        custom.reason ||
        custom.stoppedTasks ||
        custom.signInAccountId ||
        custom.folderNotice
          ? { metadata: { custom: { ...custom } } }
          : {})
      }
      return group.message
    })
  }
}

interface SegmentState {
  seenTurns: Set<string>
  segments: Map<string, string>
}

function nextMessageId(item: ChatItem, state: SegmentState): string {
  const { seenTurns, segments } = state
  if (item.kind === 'user' && seenTurns.has(item.turnId)) segments.set(item.turnId, `:${item.id}`)
  if (item.turnId) seenTurns.add(item.turnId)
  if (item.kind === 'notice') return item.id
  const role = item.kind === 'user' ? 'user' : 'agent'
  return `${item.turnId}:${role}${segments.get(item.turnId) ?? ''}`
}

export function messageForItem(items: readonly ChatItem[], itemId: string): string | undefined {
  const state: SegmentState = { seenTurns: new Set(), segments: new Map() }
  for (const item of items) {
    const messageId = nextMessageId(item, state)
    if (item.id === itemId)
      return item.kind === 'user' && item.process === 'handover'
        ? `${item.turnId}:agent`
        : messageId
  }
  return undefined
}

function partsOf(item: ChatItem): Part[] {
  switch (item.kind) {
    case 'user':
      return userParts(item.content)
    case 'agent':
      return item.content.map(partOf)
    case 'thought':
      return [{ type: 'reasoning', text: textOf(item.content) }]
    case 'tool':
      return toolParts(item)
    case 'notice':
      return [{ type: 'text', text: item.text }]
    case 'turn-end':
      return []
  }
}

// The text of a prompt that names its images with chips reads as one piece, the images follow it.
function userParts(content: ContentBlock[]): Part[] {
  const images = content.filter((block) => block.type === 'image')
  const text = textOf(content)
  if (!hasChips(text, images.length)) return content.map(partOf)
  return [{ type: 'text', text }, ...images.map(partOf)]
}

function partOf(block: ContentBlock): Part {
  switch (block.type) {
    case 'text':
      return { type: 'text', text: block.text }
    case 'image':
      return { type: 'image', image: `data:${block.mimeType};base64,${block.data}` }
    case 'audio':
      return { type: 'file', mimeType: block.mimeType, data: block.data }
    case 'resource_link':
      return { type: 'file', filename: block.name, mimeType: block.mimeType ?? '', data: block.uri }
    case 'resource': {
      const { resource } = block
      return {
        type: 'file',
        filename: resource.uri,
        mimeType: resource.mimeType ?? '',
        data: 'text' in resource ? resource.text : resource.blob
      }
    }
  }
}

function toolParts(item: ToolItem, failures?: ToolItem[]): Part[] {
  const last = failures?.at(-1) ?? item
  const args: ToolArgs = {
    title: last.title,
    status: last.status,
    toolName: last.toolName,
    input: last.input as ToolInput,
    startedAt: last.startedAt,
    completedAt: last.completedAt,
    ...(failures
      ? {
          count: failures.length,
          durationMs: failures.every(
            (tool) =>
              Number.isFinite(Date.parse(tool.startedAt)) &&
              Number.isFinite(Date.parse(tool.completedAt ?? ''))
          )
            ? failures.reduce(
                (sum, tool) =>
                  sum +
                  Math.max(0, Date.parse(tool.completedAt ?? '') - Date.parse(tool.startedAt)),
                0
              )
            : undefined
        }
      : {})
  }
  const { text, images } = toolResult(last.content, last.output, last.media)
  return [
    {
      type: 'tool-call',
      toolCallId: item.id,
      toolName: item.toolName ?? '',
      args,
      result: text || undefined,
      isError: item.status === 'failed'
    },
    ...images.map((image): Part => ({ type: 'image', image })),
    ...(last.media ?? []).map(mediaPart)
  ]
}

export const MEDIA_PART = 'media'

function mediaPart(media: HiggsfieldMedia): Part {
  return { type: `data-${MEDIA_PART}`, data: media }
}

function toolStatus(item: ToolItem): ToolArgs['status'] {
  // The adapter synthesizes this result when a dispatched call outlives its turn.
  if (
    item.status === 'failed' &&
    item.content.some(
      (entry) =>
        entry.type === 'content' &&
        entry.content.type === 'text' &&
        entry.content.text === MISSING_TOOL_RESULT
    )
  )
    return 'interrupted'
  return item.status
}

// Restart prompts saved before the reason was stored still read as a restart.
function continueReason(item: Extract<ChatItem, { kind: 'user' }>): ContinueReason | undefined {
  if (item.origin !== 'continue') return undefined
  if (item.reason) return item.reason
  return textOf(item.content).startsWith(tEnglish('prompts.restartNotice')) ? 'restart' : undefined
}

const [HEAD, TAIL] = tEnglish('prompts.askBackground', { name: '\0' }).split('\0')

// The task named by the question the strip's Ask sends, so the chat can show the short form.
function askedAbout(text: string): string | undefined {
  if (!text.startsWith(HEAD) || !text.endsWith(TAIL) || text.length < HEAD.length + TAIL.length)
    return undefined
  return text.slice(HEAD.length, text.length - TAIL.length)
}
