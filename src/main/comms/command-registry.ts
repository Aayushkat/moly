import { z } from 'zod'
import { tEnglish } from '../../renderer/src/strings/t'
import { CommandRefusal, CommandUnavailable, agentErrorText } from '../../shared/localized-error'
import { isAppCaller, type CallerContext, type MolylabContext } from './molylab-mcp'

export type CommandAccess = 'read' | 'write'

export type CommandArea = 'sessions' | 'work' | 'skills' | 'orchestrator' | 'linear' | 'jira'

export interface ToolImage {
  data: string
  mimeType: string
}

export class RefusedResult {
  constructor(readonly value: unknown) {}
}

export class WithImages {
  constructor(
    readonly value: unknown,
    readonly images: ToolImage[]
  ) {}
}

interface CommandFields<Shape extends z.ZodRawShape> {
  name: string
  shape: Shape
  description?: string
  access: CommandAccess
  area?: CommandArea
  // A checker session reports its one check and does nothing else through Moly.
  forCheckers?: boolean
  // Runs once the reply has reached the agent, never before.
  afterReply?: () => void
}

interface SessionCommand<Shape extends z.ZodRawShape> extends CommandFields<Shape> {
  forApps?: false
  available?: (ctx: MolylabContext) => boolean
  run: (ctx: MolylabContext, input: z.output<z.ZodObject<Shape>>) => Promise<unknown>
}

// Also served to apps on this computer, which call without a session of their own.
interface AppCommand<Shape extends z.ZodRawShape> extends CommandFields<Shape> {
  forApps: true
  available?: (ctx: CallerContext) => boolean
  run: (ctx: CallerContext, input: z.output<z.ZodObject<Shape>>) => Promise<unknown>
}

export type Command<Shape extends z.ZodRawShape = z.ZodRawShape> =
  SessionCommand<Shape> | AppCommand<Shape>

export interface RegisteredCommand extends CommandFields<z.ZodRawShape> {
  forApps: boolean
  schema: z.ZodObject
  available?: (ctx: CallerContext) => boolean
  run: (ctx: CallerContext, input: unknown) => Promise<unknown>
}

export type DispatchOutcome =
  | { kind: 'done'; value: unknown; images: ToolImage[]; afterReply?: () => void }
  | { kind: 'unavailable' }
  | { kind: 'failed'; text: string }

export interface DispatchedCommand {
  caller: CallerContext
  name: string
  known: boolean
  refused: boolean
  outcome: DispatchOutcome
}

export function failureText(error: unknown): string {
  return error instanceof z.ZodError
    ? tEnglish('comms.invalidArguments', { detail: z.prettifyError(error) })
    : error instanceof Error
      ? agentErrorText(error)
      : tEnglish('comms.requestFailed')
}

export class CommandRegistry {
  private readonly commands = new Map<string, RegisteredCommand>()

  private dispatched?: (event: DispatchedCommand) => void

  onDispatched(listener: (event: DispatchedCommand) => void): void {
    this.dispatched = listener
  }

  constructor(private readonly isChecker: (ctx: CallerContext) => boolean) {}

  add<Shape extends z.ZodRawShape>(command: Command<Shape>): void {
    const { name, shape, description, access, area, forCheckers, afterReply, available } = command
    const schema = z.object(shape)
    const fields = { name, shape, description, access, area, forCheckers, afterReply, schema }
    const entry: Pick<RegisteredCommand, 'available' | 'run'> = command.forApps
      ? { available: command.available, run: (ctx, input) => command.run(ctx, schema.parse(input)) }
      : {
          available: available && ((ctx) => !isAppCaller(ctx) && available(ctx)),
          run: (ctx, input) => {
            if (isAppCaller(ctx)) throw new CommandUnavailable()
            return command.run(ctx, schema.parse(input))
          }
        }
    this.commands.set(name, { ...fields, forApps: command.forApps === true, ...entry })
  }

  has(name: string): boolean {
    return this.commands.has(name)
  }

  visible(ctx: CallerContext): RegisteredCommand[] {
    return [...this.commands.values()].filter((command) => this.allowed(ctx, command))
  }

  // A read-only dispatch refuses write commands, after the session's own rules, so it never names
  // a command the session may not call.
  async dispatch(
    ctx: CallerContext,
    name: string,
    input: unknown,
    { readOnly = false }: { readOnly?: boolean } = {}
  ): Promise<DispatchOutcome> {
    const command = this.commands.get(name)
    let refused = false
    let outcome: DispatchOutcome
    try {
      if (!command || !this.allowed(ctx, command)) outcome = { kind: 'unavailable' }
      else if (readOnly && command.access === 'write') {
        refused = true
        outcome = { kind: 'failed', text: tEnglish('comms.script.writeRefused', { command: name }) }
      } else {
        const returned = await command.run(ctx, input)
        refused = returned instanceof RefusedResult
        const result = returned instanceof RefusedResult ? returned.value : returned
        const [value, images] =
          result instanceof WithImages ? [result.value, result.images] : [result, []]
        outcome = { kind: 'done', value, images, afterReply: command.afterReply }
      }
    } catch (error) {
      refused = error instanceof CommandRefusal
      outcome =
        error instanceof CommandUnavailable
          ? { kind: 'unavailable' }
          : { kind: 'failed', text: failureText(error) }
    }
    try {
      this.dispatched?.({ caller: ctx, name, known: command !== undefined, refused, outcome })
    } catch (error) {
      console.error('Counting a command call failed', error)
    }
    return outcome
  }

  // The app and checker rules are asked before the command's own availability.
  private allowed(ctx: CallerContext, command: RegisteredCommand): boolean {
    if (isAppCaller(ctx) && !command.forApps) return false
    if (this.isChecker(ctx) && command.forCheckers !== true) return false
    return command.available?.(ctx) !== false
  }
}
