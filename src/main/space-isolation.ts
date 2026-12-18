import { join } from 'node:path'
import type {
  AppState,
  ConfigModeInput,
  ConfigModeResult,
  Space,
  StrictProbe
} from '../shared/types'
import { byId } from '../shared/by-id'
import type { Platform } from '../shared/platform'
import { createOwnConfigSet, setRootsFor } from './config/own-set'
import {
  assertStrictHomeSupported,
  dedicatedAccountProblems,
  ensureSpaceStrictHome,
  launchAmbientEnv
} from './launch'
import { paths } from './paths'
import { probeStrictHome } from './strict/strict-probe'
import type { StateStore } from './store'

export interface IsolationDeps {
  store: StateStore
  shellEnv: () => Promise<NodeJS.ProcessEnv>
  refreshIdentities: () => void
  platform: Platform
}

async function assertDedicated(state: AppState, spaceId: string): Promise<void> {
  const problems = await dedicatedAccountProblems(state, spaceId)
  if (problems.length > 0) throw new Error(problems.join('\n'))
}

export async function probeSpaceStrictHome(
  { store, shellEnv, platform }: IsolationDeps,
  spaceId: string
): Promise<StrictProbe> {
  assertStrictHomeSupported(platform)
  const state = store.get()
  const space = byId(state.spaces, spaceId, 'space')
  const baseEnv = await shellEnv()
  const { home, realHome, linked, skipped } = await ensureSpaceStrictHome(state, space, baseEnv)
  const { missingTools, notes } = await probeStrictHome({
    home,
    realHome,
    shell: baseEnv['SHELL'] || process.env['SHELL'] || '/bin/zsh',
    normalEnv: baseEnv,
    strictEnv: launchAmbientEnv(baseEnv, { home, realHome, linked }),
    claudeMdFiles: [join(setRootsFor(space)?.claude ?? paths.claudeBase(), 'CLAUDE.md')]
  })
  return { home, linked, skipped, missingTools, notes }
}

export async function setStrictMode(
  deps: IsolationDeps,
  spaceId: string,
  on: boolean
): Promise<{ state: AppState; probe: StrictProbe | null }> {
  // Turning strict mode off stays possible everywhere, so a space brought from a Mac can be freed.
  if (on) {
    assertStrictHomeSupported(deps.platform)
    await assertDedicated(deps.store.get(), spaceId)
  }
  const probe = on ? await probeSpaceStrictHome(deps, spaceId) : null
  const state = deps.store.update((draft) => {
    byId(draft.spaces, spaceId, 'space').strictMode = on
  })
  deps.refreshIdentities()
  return { state, probe }
}

export async function setConfigMode(
  deps: IsolationDeps,
  spaceId: string,
  input: ConfigModeInput
): Promise<ConfigModeResult> {
  const apply = (recipe: (space: Space) => void, notes: string[] = []): ConfigModeResult => {
    const state = deps.store.update((draft) => recipe(byId(draft.spaces, spaceId, 'space')))
    deps.refreshIdentities()
    return { state, notes }
  }
  if (input.mode === 'shared') {
    return apply((space) => {
      space.configMode = 'shared'
    })
  }
  const state = deps.store.get()
  await assertDedicated(state, spaceId)
  const existing = byId(state.spaces, spaceId, 'space').ownConfigDir
  const ownConfigDir = existing ?? paths.spaceConfigRoot(spaceId)
  const { notes } =
    existing === null
      ? await createOwnConfigSet({
          root: ownConfigDir,
          from: input.from,
          claudeBase: paths.claudeBase(),
          codexBase: paths.codexBase(),
          agentsBase: paths.agentsBase()
        })
      : { notes: [] }
  return apply((space) => {
    space.configMode = 'own'
    space.ownConfigDir = ownConfigDir
  }, notes)
}
