import { vi, type Mock } from 'vitest'

export function fakeMolylabMcp(): {
  issueToken: Mock<
    (sessionId: string, o?: { linear?: boolean; jira?: boolean }) => { url: string; token: string }
  >
  revoke: Mock<(sessionId: string) => void>
} {
  let issued = 0
  return {
    issueToken: vi.fn((sessionId: string) => ({
      url: `http://127.0.0.1:1234/mcp/${sessionId}`,
      token: `molylab-token-${++issued}`
    })),
    revoke: vi.fn()
  }
}
