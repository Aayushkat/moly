import type { BuildIdentity } from '../../src/main/installed-build.ts'

// Older than any real build, so files the tests write never make the app open them read-only.
export const TEST_BUILD_ID: BuildIdentity = { builtAt: '2026-01-01T00:00:00.000Z' }
