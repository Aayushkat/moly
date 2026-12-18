import type { HttpMcpServer } from '../../src/shared/types'

export function linearServer(id: string, ref?: string): HttpMcpServer {
  return {
    id,
    name: id,
    transport: 'http',
    url: 'https://mcp.linear.app/mcp',
    ...(ref && { headerSecretRef: ref })
  }
}

export function assignLinear(state: import('../../src/shared/types').AppState, ref: string): void {
  state.linearAccounts = [
    {
      id: 'linear-account',
      label: 'linear',
      email: 'operator@example.test',
      secretRef: ref,
      createdAt: '2026-01-01'
    }
  ]
  state.spaces[0].identity.linearAccountId = 'linear-account'
}
