import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { tEnglish } from '../../renderer/src/strings/english'
import { calledLine } from '../../shared/moly-scripts'
import { SCRIPT_LIMITS } from '../scripts/script-engine'
import { runSandboxedScript, SCRIPT_WALL_MS } from '../scripts/script-sandbox'
import type { CommandAccess, RegisteredCommand, ToolImage } from './command-registry'
import type { CallerContext, MolylabMcp } from './molylab-mcp'

export const SCRIPT_TEXT_MAX = 60_000
export const SCRIPT_IMAGES = { count: 4, base64Chars: 4_000_000 }
const SEARCH_RESULTS = 8

const description = z.string().trim().min(1).max(200)
const code = z.string().min(1).max(100_000)

/** The commands that best fit `query`, best first: each query word found in a command's name,
 * area or description counts once. */
function searchCommands(
  commands: readonly RegisteredCommand[],
  query: string
): RegisteredCommand[] {
  const words = [...new Set(query.toLowerCase().split(/[^\p{L}\p{N}]+/u))].filter(
    (word) => word.length > 1
  )
  return commands
    .map((command) => {
      const haystack = [command.name.replace(/_/g, ' '), command.area, command.description]
        .join(' ')
        .toLowerCase()
      return { command, score: words.filter((word) => haystack.includes(word)).length }
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, SEARCH_RESULTS)
    .map(({ command }) => command)
}

export function cutText(text: string): string {
  return text.length <= SCRIPT_TEXT_MAX
    ? text
    : `${text.slice(0, SCRIPT_TEXT_MAX)}\n${tEnglish('comms.script.cut', { shown: SCRIPT_TEXT_MAX, total: text.length })}`
}

/** The images that fit the caps, in the order commands returned them, and how many were left out. */
export function cappedImages(images: readonly ToolImage[]): {
  kept: ToolImage[]
  leftOut: number
} {
  const kept: ToolImage[] = []
  let chars = 0
  for (const image of images) {
    if (kept.length === SCRIPT_IMAGES.count) break
    if (chars + image.data.length > SCRIPT_IMAGES.base64Chars) continue
    chars += image.data.length
    kept.push(image)
  }
  return { kept, leftOut: images.length - kept.length }
}

export function registerScriptTools(
  mcp: Pick<MolylabMcp, 'commands' | 'registerMcpOnlyTool'>,
  workerPath: string
): void {
  const runScript = async (
    ctx: CallerContext,
    snippet: string,
    access: CommandAccess,
    signal: AbortSignal
  ): Promise<{ result: CallToolResult; afterReply: Array<() => void> }> => {
    const called: string[] = []
    const images: ToolImage[] = []
    // A command still running when the script ends may finish later; its action then runs as it
    // arrives, since the reply is already out.
    const queued: Array<() => void> = []
    const seen = new Set<() => void>()
    let replied = false
    const later = (action: () => void): void => {
      if (seen.has(action)) return
      seen.add(action)
      if (replied) action()
      else queued.push(action)
    }
    const outcome = await runSandboxedScript({
      workerPath,
      snippet,
      signal,
      call: async (command, args) => {
        called.push(command)
        const dispatched = await mcp.commands.dispatch(ctx, command, args, {
          readOnly: access === 'read'
        })
        switch (dispatched.kind) {
          case 'done':
            images.push(...dispatched.images)
            if (dispatched.afterReply) later(dispatched.afterReply)
            return dispatched.value
          case 'unavailable':
            throw new Error(tEnglish('comms.script.unavailable', { command }))
          case 'failed':
            throw new Error(dispatched.text)
        }
      }
    })
    const { kept, leftOut } = cappedImages(images)
    const lines = [
      cutText(outcome.ok ? JSON.stringify(outcome.value) : outcome.message),
      ...(leftOut > 0 ? [tEnglish('comms.script.imagesLeftOut', { count: leftOut })] : []),
      calledLine(called)
    ]
    return {
      result: {
        ...(outcome.ok ? {} : { isError: true }),
        content: [
          { type: 'text', text: lines.join('\n') },
          ...kept.map(({ data, mimeType }) => ({ type: 'image' as const, data, mimeType }))
        ]
      },
      afterReply: [
        () => {
          replied = true
          for (const action of queued.splice(0)) action()
        }
      ]
    }
  }

  mcp.registerMcpOnlyTool({
    name: 'moly_search',
    description: tEnglish('comms.script.searchDescription'),
    shape: { description, query: z.string().trim().min(1).max(500) },
    run: async (ctx, { query }) => {
      const visible = mcp.commands.visible(ctx)
      const found = searchCommands(visible, query)
      const answer =
        found.length > 0
          ? {
              commands: found.map((command) => ({
                name: command.name,
                description: command.description ?? '',
                access: command.access,
                inputSchema: z.toJSONSchema(command.schema, { io: 'input' })
              }))
            }
          : {
              commands: [],
              note: tEnglish('comms.script.searchNone'),
              names: visible.map(({ name }) => name)
            }
      return {
        result: { content: [{ type: 'text', text: JSON.stringify(answer) }] },
        afterReply: []
      }
    }
  })
  const rules = tEnglish('comms.script.rules', {
    seconds: SCRIPT_WALL_MS / 1000,
    commands: SCRIPT_LIMITS.commandsInFlight,
    characters: SCRIPT_TEXT_MAX
  })
  for (const [name, access, lead] of [
    ['moly_read', 'read', tEnglish('comms.script.readDescription')],
    ['moly_run', 'write', tEnglish('comms.script.runDescription')]
  ] as const) {
    mcp.registerMcpOnlyTool({
      name,
      description: `${lead} ${rules}`,
      shape: { description, code },
      run: (ctx, input, signal) => runScript(ctx, input.code, access, signal)
    })
  }
}
