import { outputTail } from '../../shared/tool-output'
import type { SessionUpdate } from '@agentclientprotocol/sdk'
import { isLiveState, isStoppable } from '../../shared/background'
import type { BackgroundItem, TaskProgress } from '../../shared/types'
import { asRecord, type AirEnvelope } from './air'

const OUTPUT_COMMANDS = 16
// Progress text is the agent's own words; main keeps only this much of each field.
export const PROGRESS_TEXT_LIMIT = 500

export type TaskOutputSource = { file: string } | { text: string }

interface Entry {
  // The session that reported the work, the root or one of its helpers; a helper's parent.
  owner: string
  item: BackgroundItem
  // The task's tool call, whose streamed output is the task's output.
  toolCallId?: string
  // Where the agent writes the task's output, as it reported it.
  outputFile?: string
  // The helper's latest message, cut at its last tool call; a limit notice can arrive split across chunks.
  message?: { id: string | null; text: string }
}

// The helpers and background tasks of one adapter generation, descendants included.
export class BackgroundActivity {
  // Keyed by kind and id, in spawn order. A task leaves when it ends; a helper stays, so its late
  // task events still resolve; a nested helper reports to its immediate parent.
  private readonly entries = new Map<string, Entry>()
  // The helper behind each tool call it made: Codex may ask a helper's permission under the root id.
  private readonly toolCalls = new Map<string, string>()

  private readonly commands = new Map<string, string>()
  // Output streamed on a command's tool call, kept until its task is known and ends.
  private readonly outputs = new Map<string, string>()

  // Returns whether a task row gained output.
  noteToolCall(update: SessionUpdate): boolean {
    if (update.sessionUpdate !== 'tool_call' && update.sessionUpdate !== 'tool_call_update')
      return false
    const command = asRecord(update.rawInput)?.command
    if (typeof command === 'string' && command) this.commands.set(update.toolCallId, command)
    const output = streamedOutput(update, this.outputs.get(update.toolCallId))
    if (output === undefined) return false
    this.outputs.set(update.toolCallId, output)
    this.evictOutputs()
    const entry = this.taskOfToolCall(update.toolCallId)
    if (!entry || entry.item.hasOutput) return false
    entry.item.hasOutput = true
    return true
  }

  outputOf(taskId: string): TaskOutputSource | undefined {
    const entry = this.entries.get(taskKey(taskId))
    if (!entry) return undefined
    if (entry.outputFile) return { file: entry.outputFile }
    const text = entry.toolCallId === undefined ? undefined : this.outputs.get(entry.toolCallId)
    return text === undefined ? undefined : { text }
  }

  get live(): boolean {
    return [...this.entries.values()].some(({ item }) => isLiveState(item.state))
  }

  get interruptible(): boolean {
    return [...this.entries.values()].some(
      ({ item }) => (item.kind === 'helper' || item.taskType === 'turn') && isLiveState(item.state)
    )
  }

  rootTurnActive(rootId: string): boolean {
    return [...this.entries.values()].some(
      ({ owner, item }) => owner === rootId && item.taskType === 'turn' && isLiveState(item.state)
    )
  }

  // A turn task is the agent working without a prompt; it shows as the session's own status.
  items(): BackgroundItem[] {
    return structuredClone(
      [...this.entries.values()].flatMap(({ item }) =>
        item.taskType !== 'turn' && isLiveState(item.state) ? [item] : []
      )
    )
  }

  canStop(taskId: string): boolean {
    const entry = this.entries.get(taskKey(taskId))
    return entry !== undefined && isStoppable(entry.item)
  }

  hasHelper(sessionId: string): boolean {
    return this.entries.has(helperKey(sessionId))
  }

  helperOf(sessionId: string, toolCallId: string): { id: string; name: string } | undefined {
    const helperId = this.entries.has(helperKey(sessionId))
      ? sessionId
      : this.toolCalls.get(toolCallId)
    const helper = helperId === undefined ? undefined : this.entries.get(helperKey(helperId))?.item
    return helper && { id: helper.id, name: helper.name }
  }

  // observedAt is null while the agent replays history.
  apply({ sessionId, update }: AirEnvelope, rootId: string, observedAt: string | null): void {
    if (sessionId !== rootId && !this.entries.has(helperKey(sessionId))) return
    switch (update.sessionUpdate) {
      case 'subagent_spawned':
        this.entries.set(helperKey(update.subagentSessionId), {
          owner: sessionId,
          item: {
            ...started(update.subagentSessionId, observedAt),
            kind: 'helper',
            name: update.name ?? update.task ?? '',
            taskType: null,
            canStop: false
          }
        })
        return
      case 'subagent_state_update':
        this.setState(helperKey(update.subagentSessionId), update.state ?? 'disconnected')
        return
      case 'async_task_spawned': {
        const command =
          (update.toolCallId ? this.commands.get(update.toolCallId) : undefined) ||
          update.description
        this.addTask(sessionId, update.asyncTaskId, observedAt, {
          name: update.name ?? update.description ?? '',
          ...(update.taskType === 'shell' && command ? { command } : {}),
          taskType: update.taskType ?? 'task',
          canStop: update.canStop === true
        })
        const spawned = this.entries.get(taskKey(update.asyncTaskId))
        if (spawned) {
          // The adapter sends the spawn description once and omits it from later beats.
          if (update.description !== spawned.item.name)
            noteProgress(spawned.item, { description: update.description })
          spawned.toolCallId = update.toolCallId
          this.noteOutput(spawned, update.outputFilePath)
        }
        return
      }
      case 'async_task_progress': {
        const entry = this.entries.get(taskKey(update.asyncTaskId))
        if (!entry) return
        if (update.usage) entry.item.usage = update.usage
        noteProgress(entry.item, update)
        this.noteOutput(entry, update.outputFilePath)
        return
      }
      case 'async_task_state_update':
        // A live task whose spawn never arrived still holds the agent and the reaper.
        if (!this.entries.has(taskKey(update.asyncTaskId)) && isLiveState(update.state)) {
          this.addTask(sessionId, update.asyncTaskId, observedAt, {
            name: '',
            taskType: 'task',
            canStop: false
          })
        }
        this.setState(taskKey(update.asyncTaskId), update.state)
    }
  }

  helperText(helperId: string): string | undefined {
    return this.entries.get(helperKey(helperId))?.message?.text
  }

  appendHelperText(helperId: string, messageId: string | null, text: string): void {
    const entry = this.entries.get(helperKey(helperId))
    if (!entry) return undefined
    const previous = entry.message?.id === messageId ? entry.message.text : ''
    entry.message = { id: messageId, text: previous + text }
  }

  // Moly never opens a helper's own chat, so its own updates are not kept as a transcript and never
  // reach the parent's; only its context and the tool calls that name it are kept. Returns whether
  // the helper's row changed.
  applyHelperUpdate(helperId: string, update: SessionUpdate): boolean {
    const entry = this.entries.get(helperKey(helperId))
    if (!entry) return false
    if (update.sessionUpdate === 'usage_update') {
      entry.item.context = { used: update.used, size: update.size }
      return true
    }
    if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
      this.noteToolCall(update)
      this.toolCalls.set(update.toolCallId, helperId)
      if (update.sessionUpdate === 'tool_call') entry.message = undefined
    }
    return false
  }

  // The adapter is gone, and with it the work it still ran. Returns whether any row changed.
  disconnect(): boolean {
    let changed = false
    for (const [key, { item }] of this.entries) {
      if (isLiveState(item.state)) {
        this.setState(key, 'disconnected')
        changed = true
      }
    }
    return changed
  }

  private addTask(
    owner: string,
    id: string,
    observedAt: string | null,
    details: Pick<BackgroundItem, 'name' | 'taskType' | 'canStop' | 'command'>
  ): void {
    this.entries.set(taskKey(id), {
      owner,
      item: { ...started(id, observedAt), kind: 'task', ...details }
    })
  }

  private noteOutput(entry: Entry, outputFile: string | undefined): void {
    if (outputFile) entry.outputFile = outputFile
    if (entry.outputFile || (entry.toolCallId !== undefined && this.outputs.has(entry.toolCallId)))
      entry.item.hasOutput = true
  }

  private taskOfToolCall(toolCallId: string): Entry | undefined {
    return [...this.entries.values()].find(
      (entry) => entry.item.kind === 'task' && entry.toolCallId === toolCallId
    )
  }

  private evictOutputs(): void {
    for (const key of this.outputs.keys()) {
      if (this.outputs.size <= OUTPUT_COMMANDS) return
      if (!this.taskOfToolCall(key)) this.outputs.delete(key)
    }
  }

  private setState(key: string, state: string): void {
    const entry = this.entries.get(key)
    if (!entry) return
    if (entry.item.kind === 'task' && !isLiveState(state)) {
      this.entries.delete(key)
      if (entry.toolCallId !== undefined) this.outputs.delete(entry.toolCallId)
    } else entry.item.state = state
  }
}

function noteProgress(item: BackgroundItem, fields: TaskProgress): void {
  for (const key of ['summary', 'description', 'lastToolName'] as const) {
    const value = fields[key]
    const text = typeof value === 'string' ? value.trim() : ''
    if (text) item.progress = { ...item.progress, [key]: text.slice(0, PROGRESS_TEXT_LIMIT) }
  }
}

function streamedOutput(update: SessionUpdate, previous: string | undefined): string | undefined {
  if (update.sessionUpdate !== 'tool_call_update') return undefined
  const full = asRecord(update._meta?.terminal_output)?.data
  if (typeof full === 'string') return outputTail(full)
  const delta = asRecord(update._meta?.terminal_output_delta)?.data
  if (typeof delta === 'string') return outputTail((previous ?? '') + delta)
  return undefined
}

function helperKey(id: string): string {
  return `helper:${id}`
}

function taskKey(id: string): string {
  return `task:${id}`
}

function started(
  id: string,
  observedAt: string | null
): Pick<BackgroundItem, 'id' | 'state' | 'startedAt' | 'usage' | 'context'> {
  return { id, state: 'running', startedAt: observedAt, usage: null, context: null }
}
