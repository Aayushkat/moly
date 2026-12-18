import { resolve } from 'node:path'

// Relative to the repository root, where vitest and Playwright run; Playwright loads this file as CommonJS.
export const FAKE_AGENT = resolve('tests/fixtures/fake-agent.mjs')

/** The MOLY_AGENT_COMMAND value that runs `script` with this Node (default: the fake agent). */
export function fakeAgentCommand(script: string = FAKE_AGENT): string {
  return JSON.stringify([process.execPath, script])
}
