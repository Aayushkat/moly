import { inject } from 'vitest'

/** The guard policy bundled by tests/global-setup.ts, run by this Node as Moly runs it. */
export function guardPolicy(): { runner: string; script: string } {
  return { runner: process.execPath, script: inject('guardPolicyScript') }
}
