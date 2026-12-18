import { join } from 'node:path'
import {
  CONFIG_VENDORS,
  type AppState,
  type ConfigItem,
  type ConfigScope,
  type ConfigVendor
} from '../../../shared/types'
import { t } from '../../../renderer/src/strings/t'
import { paths } from '../../paths'
import { setRootsFor } from '../own-set'
import { readClaudeAccount, readClaudeProject, readClaudeSet, mcpFileItems } from './claude'
import { codexMcpItems, readCodexSet } from './codex'
import { markdownItems, uniqueIds, type ItemContext } from './common'
import { spaceMcpItems } from './mcp'
import { skillItems } from './skills'

export function listConfigScopes(state: AppState): { scope: ConfigScope; label: string }[] {
  return [
    { scope: { kind: 'base' }, label: t('config.baseLabel') },
    ...state.spaces.map((space) => ({
      scope: { kind: 'space', spaceId: space.id } as const,
      label: space.name
    })),
    ...state.aiAccounts
      .filter(({ vendor }) => CONFIG_VENDORS.some((choice) => choice === vendor))
      .map((account) => ({
        scope: { kind: 'account', accountId: account.id } as const,
        label: account.label
      })),
    ...state.projects.map((project) => ({
      scope: { kind: 'project', projectId: project.id } as const,
      label: project.name
    }))
  ]
}

export async function readConfig(
  state: AppState,
  scope: ConfigScope,
  vendor: ConfigVendor
): Promise<ConfigItem[]> {
  const ctx: ItemContext = { scope, vendor }
  return uniqueIds(await collect(state, ctx))
}

async function collect(state: AppState, ctx: ItemContext): Promise<ConfigItem[]> {
  const { scope, vendor } = ctx
  switch (scope.kind) {
    case 'base':
      return vendor === 'claude'
        ? [
            ...(await readClaudeSet(paths.claudeBase(), ctx, null)),
            ...(await mcpFileItems(join(paths.realHome(), '.claude.json'), ctx))
          ]
        : [
            ...(await readCodexSet(paths.codexBase(), ctx)),
            ...(await skillItems(join(paths.realHome(), '.agents', 'skills'), ctx))
          ]
    case 'space': {
      const space = state.spaces.find((s) => s.id === scope.spaceId)
      if (!space) throw new Error(t('config.unknownScope'))
      const own = setRootsFor(space)
      const set =
        vendor === 'claude'
          ? await readClaudeSet(own?.claude ?? paths.claudeBase(), ctx, own ? null : space.plugins)
          : await readCodexSet(own?.codex ?? paths.codexBase(), ctx)
      return [...set, ...spaceMcpItems(state, space, ctx)]
    }
    case 'account': {
      const account = state.aiAccounts.find((a) => a.id === scope.accountId)
      if (!account) throw new Error(t('config.unknownScope'))
      if (account.vendor !== vendor) return []
      return vendor === 'claude'
        ? readClaudeAccount(account.configDir, ctx)
        : codexMcpItems(join(account.configDir, 'config.toml'), ctx)
    }
    case 'project': {
      const project = state.projects.find((p) => p.id === scope.projectId)
      if (!project) throw new Error(t('config.unknownScope'))
      return vendor === 'claude'
        ? readClaudeProject(project.repoPath, ctx)
        : markdownItems(join(project.repoPath, 'AGENTS.md'), ctx, 'agentsmd')
    }
  }
}
