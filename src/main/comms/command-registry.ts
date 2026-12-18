import { z } from 'zod'
import { tEnglish } from '../../renderer/src/strings/t'
import { agentErrorText } from '../../shared/localized-error'
import type { MolylabContext } from './molylab-mcp'

export type CommandAccess = 'read' | 'write'

export type CommandArea = 'sessions' | 'work' | 'skills' | 'orchestrator' | 'linear'

export interface ToolImage {
  data: string
  mimeType: string
}

export class WithImages {
  constructor(
    readonly value: unknown,
    readonly images: ToolImage[]
  ) {}
}

export interface Command<Shape extends z.ZodRawShape = z.ZodRawShape> {
  name: string
  shape: Shape
  description?: string
  access: CommandAccess
  area?: CommandArea
  available?: (ctx: MolylabContext) => boolean
  // A checker session reports its one check and does nothing else through Moly.
  forCheckers?: boolean
  // Runs once the reply has reached the agent, never before.
  afterReply?: () => void
  run: (ctx: MolylabContext, input: z.output<z.ZodObject<Shape>>) => Promise<unknown>
}

export interface RegisteredCommand extends Omit<Command, 'shape' | 'run'> {
  schema: z.ZodObject
  run: (ctx: MolylabContext, input: unknown) => Promise<unknown>
}

export type DispatchOutcome =
  | { kind: 'done'; value: unknown; images: ToolImage[]; afterReply?: () => void }
  | { kind: 'unavailable' }
  | { kind: 'failed'; text: string }

export function failureText(error: unknown): string {
  return error instanceof z.ZodError
    ? tEnglish('comms.invalidArguments', { detail: z.prettifyError(error) })
    : error instanceof Error
      ? agentErrorText(error)
      : tEnglish('comms.requestFailed')
}

export class CommandRegistry {
  private readonly commands = new Map<string, RegisteredCommand>()

  constructor(private readonly isChecker: (ctx: MolylabContext) => boolean) {}

  add<Shape extends z.ZodRawShape>({ shape, run, ...meta }: Command<Shape>): void {
    const schema = z.object(shape)
    this.commands.set(meta.name, {
      ...meta,
      schema,
      run: (ctx, input) => run(ctx, schema.parse(input))
    })
  }

  has(name: string): boolean {
    return this.commands.has(name)
  }

  visible(ctx: MolylabContext): RegisteredCommand[] {
    return [...this.commands.values()].filter((command) => this.allowed(ctx, command))
  }

  async dispatch(ctx: MolylabContext, name: string, input: unknown): Promise<DispatchOutcome> {
    const command = this.commands.get(name)
    try {
      if (!command || !this.allowed(ctx, command)) return { kind: 'unavailable' }
      const result = await command.run(ctx, input)
      const [value, images] =
        result instanceof WithImages ? [result.value, result.images] : [result, []]
      return { kind: 'done', value, images, afterReply: command.afterReply }
    } catch (error) {
      return { kind: 'failed', text: failureText(error) }
    }
  }

  // The checker rule is asked before the command's own availability.
  private allowed(ctx: MolylabContext, command: RegisteredCommand): boolean {
    if (this.isChecker(ctx) && command.forCheckers !== true) return false
    return command.available?.(ctx) !== false
  }
}
