import { expect, it } from 'vitest'
import { installOnExit } from '../../src/main/self-update/install-on-exit'

const ready = { ready: 'c1', failed: null, problems: [] }

it('installs the ready update on a relaunch and on a quit', () => {
  expect(installOnExit({ ...ready, kind: 'relaunch' })).toBe('c1')
  expect(installOnExit({ ...ready, kind: 'quit' })).toBe('c1')
})

it.each([
  ['nothing is ready', { kind: 'quit', ready: null }],
  ['the system is shutting down', { kind: 'shutdown' }],
  ['saving had problems', { kind: 'relaunch', problems: [{ message: 'x' }] }],
  ['its helper did not start before', { kind: 'relaunch', failed: 'c1' }]
] as const)('does not install when %s', (_name, change) => {
  expect(installOnExit({ ...ready, ...change })).toBeNull()
})
