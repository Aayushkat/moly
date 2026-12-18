import { afterEach, expect, it, vi } from 'vitest'
import { Messenger, registerMessagingTools } from '../../src/main/comms/messenger'
import { MolylabMcp } from '../../src/main/comms/molylab-mcp'
import { registerLinearTools } from '../../src/main/linear/tools'
import { OrchestratorTools, type OrchestratorToolsDeps } from '../../src/main/orchestrator/tools'
import { SkillAgentTools } from '../../src/main/skills/agent-tools'
import type { StateStore } from '../../src/main/store'
import { WorkTools, type WorkToolsDeps } from '../../src/main/work/work-tools'

const unused = <T>(): T => ({}) as T

afterEach(() => {
  vi.restoreAllMocks()
})

it('every production registerTool call declares access and area', () => {
  const registered = vi.spyOn(MolylabMcp.prototype, 'registerTool')
  const mcp = new MolylabMcp({
    server: { port: 0, route: () => {} },
    store: unused<StateStore>(),
    sessions: { transcriptSnapshot: () => [] }
  })
  registerMessagingTools(mcp, unused<Messenger>())
  registerLinearTools(mcp, { store: unused<StateStore>() })
  new WorkTools(unused<WorkToolsDeps>()).register(mcp)
  new OrchestratorTools(unused<OrchestratorToolsDeps>()).register(mcp)
  new SkillAgentTools(unused<ConstructorParameters<typeof SkillAgentTools>[0]>()).register(mcp)

  expect(registered.mock.calls.length).toBeGreaterThan(30)
  for (const [name, , , , options] of registered.mock.calls) {
    expect(options?.access, name).toMatch(/^(read|write)$/)
    expect(options?.area, name).toBeDefined()
  }
})
