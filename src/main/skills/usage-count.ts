import type { SkillUsage, SkillUse } from '../../shared/types'
import { dayOf } from '../../shared/day'
import { isRecord } from '../../shared/record'

const WINDOW_DAYS = 30

export interface SkillCall extends SkillRef {
  id: string
  at: string
  project?: string
}

function windowDays(now: Date): Date[] {
  return Array.from(
    { length: WINDOW_DAYS },
    (_, index) =>
      new Date(now.getFullYear(), now.getMonth(), now.getDate() - (WINDOW_DAYS - 1 - index))
  )
}

export function windowStart(now: Date): number {
  return windowDays(now)[0].getTime()
}

function parseEntry(line: string): Record<string, unknown> | null {
  try {
    const entry: unknown = JSON.parse(line)
    return isRecord(entry) ? entry : null
  } catch {
    return null
  }
}

export function sessionFolder(line: string): string | undefined {
  const cwd = parseEntry(line)?.cwd
  return typeof cwd === 'string' ? cwd : undefined
}

export interface SkillRef {
  name: string
  pack?: string
}

// A skill run of a session; it ends at the next user message of that session.
export interface SkillRun {
  name: string
  from: number
  until?: number
}

export interface SessionRuns {
  // The folder the session ran in, not a line's own cwd, which moves after a cd.
  project: string | undefined
  // A read of a SKILL.md during one of these runs is the same run, not a new one.
  runs: SkillRun[]
  // Runs of the session a subagent belongs to.
  parentRuns?: readonly SkillRun[]
}

const COMMAND = /<command-name>\/?([^<\s]+)<\/command-name>/
const SKILL_FILE =
  /(?:^|[/\s'"=])(?:plugins\/cache\/[^/\s]+\/([^/\s]+)\/[^/\s]+\/)?skills\/([^/\s'"\\*?$[\]{}]+)\/SKILL\.md/g
const SED_IN_PLACE = /^(?:-[A-Za-z]*i|--in-place)/
const WORD = /(?:'[^']*'|"[^"]*"|\S)+/g
const REDIRECT = />/
const READERS = new Set([
  'cat',
  'head',
  'tail',
  'less',
  'more',
  'bat',
  'grep',
  'rg',
  'awk',
  'wc',
  'sed'
])
// Their first operand is a pattern or script, not a file.
const PATTERN_FIRST = new Set(['grep', 'rg', 'awk', 'sed'])
const PREFIXES = new Set(['sudo', 'env'])

// Splits a command at `&`, `&&`, `||`, `;`, `|` and newlines that are not inside quotes; `>|`, `>&` and `&>` are redirects.
function commandSegments(command: string): string[] {
  return command.match(/(?:'[^']*'|"[^"]*"|>\||(?<=>)&|&(?=>)|[^'"&|;\n])+/g) ?? []
}

const HEREDOC_OPERATOR = /<<(-?)\s*(['"]?)\\?([^\s<>|&;()'"\\]+)\2/y

interface Heredoc {
  marker: string
  stripTabs: boolean
}

function atWordStart(text: string, at: number): boolean {
  return at === 0 || /[\s;&|(]/.test(text[at - 1])
}

// The index after the single quote that closes the one opened at `from`, or the end when it never closes.
function afterSingleQuote(text: string, from: number): number {
  const close = text.indexOf("'", from + 1)
  return close === -1 ? text.length : close + 1
}

// The index after the `$'…'` string opened at `from`, where a backslash escapes the next character, or the end when it never closes.
function afterAnsiCQuote(text: string, from: number): number {
  for (let at = from + 2; at < text.length; at += 1) {
    if (text[at] === '\\') at += 1
    else if (text[at] === "'") return at + 1
  }
  return text.length
}

// The index after the parenthesis that closes the group whose first one is at `from`.
function afterParens(text: string, from: number): number {
  let depth = 0
  for (let at = from; at < text.length; at += 1) {
    if (text[at] === '(') depth += 1
    else if (text[at] === ')' && (depth -= 1) === 0) return at + 1
  }
  return text.length
}

// The index after the bodies of the heredocs started on the line that ended at `from`, in order.
function afterBodies(text: string, from: number, heredocs: Heredoc[]): number {
  let at = from
  for (const { marker, stripTabs } of heredocs) {
    while (at < text.length) {
      const end = text.indexOf('\n', at)
      const line = text.slice(at, end === -1 ? text.length : end)
      at = end === -1 ? text.length : end + 1
      if ((stripTabs ? line.replace(/^\t+/, '') : line) === marker) break
    }
  }
  return at
}

type Context = { kind: 'code'; parens: number } | { kind: 'double-quote' }

// Drops heredoc bodies and their closing markers: those lines are text, not commands. A `<<` inside quotes,
// a comment, `$(( ))` or `(( ))` is not a heredoc, however many lines the quote spans; a `$( )` inside double
// quotes is code again.
function withoutHeredocBodies(command: string): string {
  let kept = ''
  let heredocs: Heredoc[] = []
  const contexts: Context[] = [{ kind: 'code', parens: 0 }]
  let at = 0
  while (at < command.length) {
    const context = contexts[contexts.length - 1]
    const char = command[at]
    let next = at + 1
    if (context.kind === 'double-quote') {
      if (char === '\\') next = at + 2
      else if (char === '"') contexts.pop()
      else if (command.startsWith('$((', at)) next = afterParens(command, at + 1)
      else if (command.startsWith('$(', at)) {
        contexts.push({ kind: 'code', parens: 0 })
        next = at + 2
      }
    } else if (command.startsWith("$'", at)) next = afterAnsiCQuote(command, at)
    else if (char === "'") next = afterSingleQuote(command, at)
    else if (char === '"') contexts.push({ kind: 'double-quote' })
    else if (char === '\\') next = at + 2
    else if (char === '#' && atWordStart(command, at)) {
      const end = command.indexOf('\n', at)
      next = end === -1 ? command.length : end
    } else if (command.startsWith('$((', at)) next = afterParens(command, at + 1)
    else if (command.startsWith('((', at) && atWordStart(command, at))
      next = afterParens(command, at)
    else if (command.startsWith('$(', at)) {
      contexts.push({ kind: 'code', parens: 0 })
      next = at + 2
    } else if (char === '(') context.parens += 1
    else if (char === ')') {
      if (context.parens > 0) context.parens -= 1
      else if (contexts.length > 1) contexts.pop()
    } else if (command.startsWith('<<', at)) {
      HEREDOC_OPERATOR.lastIndex = at
      const match = HEREDOC_OPERATOR.exec(command)
      if (match) {
        heredocs.push({ marker: match[3], stripTabs: match[1] === '-' })
        next = HEREDOC_OPERATOR.lastIndex
      } else next = at + 2
    } else if (char === '\n' && heredocs.length > 0) {
      kept += '\n'
      at = afterBodies(command, at + 1, heredocs)
      heredocs = []
      continue
    }
    kept += command.slice(at, next)
    at = next
  }
  return kept
}

function operands(words: string[]): string[] {
  const found: string[] = []
  for (let at = 0; at < words.length; at += 1) {
    if (!REDIRECT.test(words[at])) found.push(words[at])
    else if (/>\|?$/.test(words[at])) at += 1
  }
  return found
}

// The command and its arguments once `sudo`, `env`, `VAR=value` words and a path prefix are set aside.
function commandOf(segment: string): { command: string; args: string[] } | null {
  const words = segment.replace(/^[({\s]+/, '').match(WORD) ?? []
  let at = 0
  while (at < words.length) {
    const word = words[at]
    if (PREFIXES.has(word) || /^[A-Za-z_]\w*=/.test(word)) at += 1
    else break
  }
  if (at >= words.length) return null
  return { command: words[at].replace(/^.*\//, ''), args: words.slice(at + 1) }
}

function fileArguments(command: string, args: string[]): string[] {
  const positional = operands(args).filter((word) => !word.startsWith('-'))
  return PATTERN_FIRST.has(command) ? positional.slice(1) : positional
}

function skillFiles(text: string): SkillRef[] {
  return [...text.matchAll(SKILL_FILE)].map(([, pack, name]) => ({
    name,
    ...(pack ? { pack } : {})
  }))
}

function wholeSkillFile(word: string): SkillRef[] {
  const path = word.replace(/['"]/g, '').replace(/[)}]+$/, '')
  return /\/SKILL\.md$/.test(path) ? skillFiles(path).slice(-1) : []
}

// Skills whose SKILL.md a known reader reads as a file argument; any other command is not a run.
function readByCommand(command: string): SkillRef[] {
  return commandSegments(withoutHeredocBodies(command)).flatMap((segment) => {
    const parsed = commandOf(segment)
    if (!parsed || !READERS.has(parsed.command)) return []
    if (parsed.command === 'sed' && parsed.args.some((word) => SED_IN_PLACE.test(word))) return []
    return fileArguments(parsed.command, parsed.args).flatMap(wholeSkillFile)
  })
}

function splitName(full: string): SkillRef | null {
  const colon = full.indexOf(':')
  const name = full.slice(colon + 1).trim()
  if (!name) return null
  const pack = colon > 0 ? full.slice(0, colon).trim() : ''
  return { name, ...(pack ? { pack } : {}) }
}

function callOf(id: string, parts: SkillRef | null, at: string, session: SessionRuns): SkillCall[] {
  if (!parts) return []
  session.runs.push({ name: parts.name, from: Date.parse(at) })
  return [{ id, ...parts, at, ...(session.project ? { project: session.project } : {}) }]
}

function during(run: SkillRun, name: string, time: number): boolean {
  return run.name === name && run.from <= time && (run.until === undefined || time < run.until)
}

function alreadyRun(session: SessionRuns, name: string, at: string): boolean {
  const time = Date.parse(at)
  return [...session.runs, ...(session.parentRuns ?? [])].some((run) => during(run, name, time))
}

function skillCall(
  block: unknown,
  at: string,
  session: SessionRuns,
  installed: ReadonlySet<string>
): SkillCall[] {
  if (!isRecord(block) || block.type !== 'tool_use' || typeof block.id !== 'string') return []
  const input = block.input
  if (!isRecord(input)) return []
  if (block.name === 'Skill')
    return typeof input.skill === 'string'
      ? callOf(block.id, splitName(input.skill), at, session)
      : []
  const files =
    block.name === 'Read' && typeof input.file_path === 'string'
      ? skillFiles(input.file_path)
      : block.name === 'Bash' && typeof input.command === 'string'
        ? readByCommand(input.command)
        : []
  const id = block.id
  return files.flatMap((file) =>
    alreadyRun(session, file.name, at) || !installed.has(file.name)
      ? []
      : callOf(`${id}:${file.name}`, file, at, session)
  )
}

function userText(message: unknown): string | null {
  if (!isRecord(message)) return null
  if (typeof message.content === 'string') return message.content
  if (!Array.isArray(message.content)) return null
  const texts = message.content.flatMap((block) =>
    isRecord(block) && block.type === 'text' && typeof block.text === 'string' ? [block.text] : []
  )
  return texts.length > 0 ? texts.join('\n') : null
}

function commandCall(
  entry: Record<string, unknown>,
  at: string,
  session: SessionRuns,
  installed: ReadonlySet<string>
): SkillCall[] {
  const text = userText(entry.message)
  if (text === null || entry.isMeta === true) return []
  if (entry.isSidechain !== true) {
    const time = Date.parse(at)
    for (const run of session.runs) run.until ??= time
  }
  const full = COMMAND.exec(text)?.[1]
  const parts = full === undefined ? null : splitName(full)
  if (!parts || !installed.has(parts.name) || typeof entry.uuid !== 'string') return []
  return callOf(`command:${entry.uuid}`, parts, at, session)
}

// Reads one history line in session order; `session.runs` is updated as lines are read.
export function callsInLine(
  line: string,
  session: SessionRuns,
  installed: ReadonlySet<string>
): SkillCall[] {
  const entry = parseEntry(line)
  if (!entry || typeof entry.timestamp !== 'string') return []
  if (Number.isNaN(Date.parse(entry.timestamp))) return []
  const at = entry.timestamp
  if (entry.type === 'user') return commandCall(entry, at, session, installed)
  const message = entry.message
  if (entry.type !== 'assistant' || !isRecord(message) || !Array.isArray(message.content)) return []
  return message.content.flatMap((block) => skillCall(block, at, session, installed))
}

function byCallsThen<T extends { calls: number }>(
  key: (item: T) => string
): (a: T, b: T) => number {
  return (a, b) => b.calls - a.calls || key(a).localeCompare(key(b))
}

export function summarizeUsage(calls: SkillCall[], now: Date): SkillUsage {
  const start = windowStart(now)
  const skills = new Map<string, SkillUse>()
  const days = new Map(windowDays(now).map((day) => [dayOf(day), 0]))
  const projects = new Map<string, number>()
  for (const call of calls) {
    const time = Date.parse(call.at)
    if (time < start) continue
    const key = `${call.pack ?? ''}:${call.name}`
    const skill = skills.get(key)
    if (!skill)
      skills.set(key, {
        name: call.name,
        ...(call.pack ? { pack: call.pack } : {}),
        calls: 1,
        lastCall: call.at
      })
    else {
      skill.calls += 1
      if (time > Date.parse(skill.lastCall)) skill.lastCall = call.at
    }
    const day = dayOf(new Date(time))
    const count = days.get(day)
    if (count !== undefined) days.set(day, count + 1)
    if (call.project) projects.set(call.project, (projects.get(call.project) ?? 0) + 1)
  }
  return {
    skills: [...skills.values()].sort(byCallsThen((skill) => `${skill.name}:${skill.pack ?? ''}`)),
    days: [...days].map(([day, calls]) => ({ day, calls })),
    projects: [...projects]
      .map(([path, calls]) => ({ path, calls }))
      .sort(byCallsThen((project) => project.path))
  }
}
