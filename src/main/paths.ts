import { app } from 'electron'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { storedPath } from './path-check'
import { platform } from './platform'

const guards = (): string => join(paths.molyHome(), 'guards')

export const paths = {
  downloads: (): string => app.getPath('downloads'),
  codexRulesFile: (): string => join(guards(), 'codex.rules'),
  codexWrapper: (): string => join(guards(), platform === 'windows' ? 'codex.cmd' : 'codex'),
  noPrompt: (): string => join(guards(), 'no-prompt'),
  noBrowser: (): string => join(guards(), 'no-browser.cmd'),
  gitHooksDir: (): string => join(paths.molyHome(), 'git-hooks'),
  shimsDir: (): string => join(paths.molyHome(), 'shims'),
  userData: (): string => resolve(process.env['MOLY_USER_DATA'] || app.getPath('userData')),
  promptImagesDir: (): string => join(paths.userData(), 'prompt-images'),
  mediaDir: (): string => join(paths.userData(), 'media'),
  checkpointsDir: (): string => join(paths.userData(), 'checkpoints'),
  handoffsDir: (): string => join(paths.userData(), 'handoffs'),
  probeCwd: (): string => join(paths.userData(), 'probe-cwd'),
  stateFile: (): string => join(paths.userData(), 'state.json'),
  conversationIndex: (): string => join(paths.userData(), 'conversations.sqlite'),
  secretsVault: (): string => join(paths.userData(), 'secrets.vault.json'),
  orchestratorsDir: (): string => join(paths.userData(), 'orchestrators'),
  updatesDir: (): string => join(paths.userData(), 'updates'),
  // Where Electron keeps each persistent session's browser data.
  partitionsDir: (): string => join(paths.userData(), 'Partitions'),
  // Beside the state folder, never in it: an install copies and restores that folder whole.
  installDir: (): string => `${paths.userData()} Update`,
  heldDeletesFile: (): string => join(paths.userData(), 'held-deletes.json'),
  limitHistoryFile: (): string => join(paths.userData(), 'limit-history.json'),
  windowFile: (): string => join(paths.userData(), 'window.json'),
  skillsScanFile: (): string => join(paths.userData(), 'skills-scan.json'),
  skillUsageFile: (): string => join(paths.userData(), 'skills-usage.json'),
  tidyKeptFile: (): string => join(paths.userData(), 'skills-tidy.json'),
  worktreeRoot: (): string =>
    resolve(process.env['MOLY_WORKTREE_ROOT'] || join(homedir(), 'molylab', 'worktrees')),
  accountsRoot: (): string =>
    storedPath(
      resolve(process.env['MOLY_ACCOUNTS_ROOT'] || join(homedir(), 'molylab', 'accounts'))
    ),
  // Never $CLAUDE_CONFIG_DIR: Moly Lab may itself run inside an account folder
  claudeBase: (): string => resolve(process.env['MOLY_CLAUDE_BASE'] || join(homedir(), '.claude')),
  codexBase: (): string => resolve(process.env['MOLY_CODEX_BASE'] || join(homedir(), '.codex')),
  agentsBase: (): string => resolve(process.env['MOLY_AGENTS_BASE'] || join(homedir(), '.agents')),
  // An unpackaged run (dev start, a builder's check) gets a home of its own, and with it its own
  // guards, shims, hooks, skills library, spaces and strict homes: those under ~/molylab wire the
  // installed Moly's agents to its executable. Worktrees and accounts keep their own settings.
  molyHome: (): string =>
    resolve(
      process.env['MOLY_HOME'] ||
        (app.isPackaged ? join(homedir(), 'molylab') : join(paths.userData(), 'moly-home'))
    ),
  skillsLibrary: (): string => join(paths.molyHome(), 'skills'),
  trash: (): string => join(paths.realHome(), '.Trash'),
  realHome: (): string => resolve(process.env['MOLY_REAL_HOME'] || homedir()),
  strictHome: (spaceId: string): string => join(paths.molyHome(), 'homes', spaceId),
  managedGitConfig: (): string => join(paths.molyHome(), 'git', 'global.gitconfig'),
  spacesRoot: (): string => join(paths.molyHome(), 'spaces'),
  spaceConfigRoot: (spaceId: string): string => join(paths.spacesRoot(), spaceId, 'config'),
  spaceHistoryBase: (spaceId: string): string => join(paths.spacesRoot(), spaceId, 'history')
}
