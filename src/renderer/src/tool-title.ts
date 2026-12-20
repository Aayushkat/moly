import { calledCommands, molyScriptTool, scriptDescription } from '../../shared/moly-scripts'
import type { ChatItem, Session, Task } from '../../shared/types'
import type { en } from './strings/en'
import { tIn } from './strings/t'

type Language = Parameters<typeof tIn>[0]
type Tool = Exclude<keyof typeof en.chat.toolTitles, 'failed'>

export interface ToolNames {
  sessions: readonly Pick<Session, 'id' | 'name' | 'taskId'>[]
  tasks: readonly Pick<Task, 'id' | 'title'>[]
  language?: Language
}

export interface ToolTitleInput {
  toolName?: string | null
  title: string
  input?: unknown
  result?: unknown
  status: Extract<ChatItem, { kind: 'tool' }>['status']
}

export interface ToolTitle {
  lead: string
  detail: string
  rawName: string
  separator: string
  failureReason: string | null
  commands?: string
}

// Each locally registered tool chooses its own target; remote tools use the generic title.
const targets = {
  list_sessions: [],
  read_session: ['id'],
  send_message: ['to'],
  create_task: ['title'],
  create_session: ['sessionId', 'taskId'],
  wait_for_session: ['id'],
  list_skills: [],
  skill_status: ['name'],
  request_skill: ['name'],
  request_secret: ['names'],
  start_work: ['title'],
  work_built: ['item'],
  report_check: ['item'],
  report_fixes: ['item'],
  work_status: ['item'],
  orchestrator_status: [],
  add_goal: ['goal', 'ticket'],
  reprioritise: ['goal'],
  hold_goals: ['goals'],
  resume_goals: ['goals'],
  put_aside_task: ['task'],
  cancel_goal: ['goal'],
  delete_goal: ['goal'],
  resume_task: ['task'],
  retry_task: ['task'],
  stop_full_run: [],
  run_full_run: [],
  accept_task: ['task'],
  explain_goal: ['goal'],
  explain_task: ['task'],
  change_plan: ['goal'],
  propose_pull_requests: [],
  open_pull_requests: [],
  merge_pull_request: ['pull'],
  fix_pull_request: ['pull', 'task'],
  change_setting: ['setting'],
  update_moly: [],
  submit_plan: [],
  give_to_orchestrator: ['title'],
  linear_read_issue: ['issue'],
  linear_image: ['url'],
  linear_team: ['team'],
  linear_find_issues: ['query', 'project', 'team'],
  linear_create_issue: ['title'],
  linear_update_issue: ['issue'],
  linear_comment: ['issue'],
  linear_edit_comment: ['id'],
  linear_delete_comment: ['id'],
  linear_relate: ['issue', 'other'],
  linear_unrelate: ['issue', 'other'],
  linear_attach_link: ['issue'],
  moly_search: ['description'],
  moly_read: ['description'],
  moly_run: ['description']
} satisfies Record<Tool, readonly string[]>

function parseValue(value: unknown): unknown {
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

function record(value: unknown): Record<string, unknown> {
  const parsed = parseValue(value)
  return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : {}
}

export function toolInput(value: unknown): unknown {
  const outer = parseValue(value)
  return typeof outer === 'object' && outer !== null && Object.hasOwn(outer, 'arguments')
    ? parseValue(record(outer).arguments)
    : outer
}

function words(value: string): string {
  const spaced = value.replace(/[_-]+/g, ' ')
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

export function toolFields(
  value: unknown,
  names: Record<string, string>,
  language: Language = 'en'
): [string, unknown][] {
  const input = toolInput(value)
  const fields: [string, unknown][] =
    typeof input === 'object' && input !== null && !Array.isArray(input)
      ? Object.entries(input)
      : [[tIn(language, 'chat.toolInput'), input]]
  return fields.map(([key, value]) => {
    const name = typeof value === 'string' && Object.hasOwn(names, value) ? names[value] : undefined
    const label = key === 'id' && name ? tIn(language, 'chat.toolSession') : words(key)
    return [label, name ?? value]
  })
}

function text(value: unknown): string {
  if (Array.isArray(value)) return value.map(text).filter(Boolean).join(', ')
  return typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : ''
}

function resultRecord(value: unknown): Record<string, unknown> {
  const parsed = record(value)
  if (Array.isArray(parsed.content)) {
    for (const entry of parsed.content) {
      const item = record(entry)
      if (item.type === 'text') {
        const found = record(item.text)
        if (Object.keys(found).length) return found
      }
    }
  }
  return parsed
}

export function resultText(value: unknown): string {
  if (typeof value === 'string') return value
  const parsed = record(value)
  if (Array.isArray(parsed.content)) {
    return parsed.content
      .map((entry) => text(record(entry).text))
      .filter(Boolean)
      .join('\n')
  }
  return text(parsed.message)
}

export function errorLine(value: string, language: Language = 'en'): string {
  return (
    value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0 && !/^(?:`{3,}|~{3,})/.test(line)) ??
    tIn(language, 'chat.toolTitles.failed')
  )
}

export function groupToolFailures<T extends ToolTitleInput & { turnId?: string | null }>(
  calls: readonly T[]
): T[][] {
  const groups: T[][] = []
  let previousKey: string | undefined
  for (const call of calls) {
    const key = JSON.stringify(
      [call.turnId, call.toolName ?? call.title, call.input, errorLine(resultText(call.result))],
      (_key, value: unknown) =>
        typeof value === 'object' && value !== null && !Array.isArray(value)
          ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
          : value
    )
    const last = groups.at(-1)
    if (key === previousKey && last) last.push(call)
    else groups.push([call])
    previousKey = key
  }
  return groups
}

export function toolTitle(call: ToolTitleInput, names: ToolNames): ToolTitle {
  const language = names.language ?? 'en'
  const rawName = call.toolName ?? call.title
  const failureReason =
    call.status === 'failed' ? errorLine(resultText(call.result), language) : null
  const base = { rawName, failureReason, separator: ' ' }
  const script = molyScriptTool({ title: rawName })
  if (script)
    return {
      ...base,
      lead:
        scriptDescription(call.input) ??
        (call.title !== rawName ? call.title : tIn(language, `chat.toolTitles.${script}`)),
      detail: '',
      commands: calledCommands(resultText(call.result)) ?? undefined
    }
  const match = /^(?:mcp__(.+?)__(.+)|mcp\.([^.]+)\.(.+))$/.exec(rawName)
  if (!match) return { ...base, lead: call.title, detail: '' }
  const server = match[1] ?? match[3]
  const tool = match[2] ?? match[4]
  if (server !== 'molylab' || !Object.hasOwn(targets, tool)) {
    return {
      ...base,
      separator: ' · ',
      lead: words(server),
      detail: tool.replace(/[_-]+/g, ' ')
    }
  }
  const known = tool as Tool
  const input = record(toolInput(call.input))
  const result = resultRecord(call.result)
  const sessionName = (id: string): string => {
    const session = names.sessions.find((session) => session.id === id)
    if (!session) return id
    const task = names.tasks.find((task) => task.id === session.taskId)
    return [session.name, task?.title].filter(Boolean).join(' · ')
  }
  let detail = targets[known]
    .map((key) => {
      const source = key === 'setting' ? record(input.change) : input
      return text(source[key]) || text(result[key])
    })
    .filter(Boolean)
    .join(' · ')
  if (['read_session', 'send_message', 'wait_for_session', 'create_session'].includes(known)) {
    const id = text(input.id) || text(input.to) || text(result.sessionId)
    detail = id ? sessionName(id) : detail
  }
  let lead = tIn(language, `chat.toolTitles.${known}`)
  if (known.startsWith('linear_')) {
    if (['linear_read_issue', 'linear_create_issue', 'linear_update_issue'].includes(known)) {
      detail = [text(result.id) || text(input.issue), text(result.title) || text(input.title)]
        .filter(Boolean)
        .join(' ')
    }
    detail = [lead, detail].filter(Boolean).join(' ')
    lead = tIn(language, 'linear.title')
  }
  return { ...base, lead, detail, separator: known.startsWith('linear_') ? ' · ' : ' ' }
}
