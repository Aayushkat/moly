import type { McpServerInput } from '../../shared/types'

export interface McpFormState {
  id?: string
  name: string
  transport: 'http' | 'stdio'
  url: string
  command: string
  args: string[]
  headerName: string
}

export function mcpServerInput(draft: McpFormState): McpServerInput {
  return {
    id: draft.id,
    name: draft.name,
    ...(draft.transport === 'http'
      ? { transport: 'http', url: draft.url.trim(), headerName: draft.headerName || undefined }
      : {
          transport: 'stdio',
          command: draft.command.trim(),
          args: draft.args.filter((arg) => arg.trim() !== '')
        })
  }
}

// Moly sends the header value as typed, so an Authorization value needs its scheme, such as Bearer.
export const isAuthorizationHeader = (name: string): boolean =>
  name.trim().toLowerCase() === 'authorization'
