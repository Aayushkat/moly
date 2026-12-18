import { RequestError } from '@agentclientprotocol/sdk'

export class HistoryLoadError extends Error {}

export function isHistoryError(error: unknown): boolean {
  // Both adapters return -32002 for missing sessions; Claude's message is only "Resource not found".
  return error instanceof RequestError && error.code === -32002
}

export function isUnstoredCodexSession(error: unknown): boolean {
  // codex-acp stores a session with its first turn, so loading one that never had a turn fails with an internal error.
  return error instanceof RequestError && error.code === -32603
}
