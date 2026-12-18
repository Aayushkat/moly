import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'
import type { TestProject } from 'vitest/node'

declare module 'vitest' {
  export interface ProvidedContext {
    guardPolicyScript: string
    scriptWorker: string
  }
}

function bundle(entry: string, outfile: string): Promise<unknown> {
  return build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    packages: 'external',
    logLevel: 'error'
  })
}

// The guard launchers run the policy as one script and scripts run in a worker entry, so tests
// bundle both once, as the app build does. The worker sits under the repository's out/ so QuickJS
// and its .wasm resolve from node_modules, as they do from the built app.
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const policyDir = await mkdtemp(join(tmpdir(), 'moly-guard-policy-'))
  const outDir = join(project.config.root, 'out')
  await mkdir(outDir, { recursive: true })
  const workerDir = await mkdtemp(join(outDir, 'script-worker-test-'))
  const guardPolicyScript = join(policyDir, 'guard-policy.js')
  const scriptWorker = join(workerDir, 'script-worker.js')
  await Promise.all([
    bundle('src/main/guards/policy-main.ts', guardPolicyScript),
    bundle('src/main/scripts/script-worker.ts', scriptWorker)
  ])
  project.provide('guardPolicyScript', guardPolicyScript)
  project.provide('scriptWorker', scriptWorker)
  return async () => {
    await rm(policyDir, { recursive: true, force: true })
    await rm(workerDir, { recursive: true, force: true })
  }
}
