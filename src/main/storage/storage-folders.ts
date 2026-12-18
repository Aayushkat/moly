import { join } from 'node:path'
import { withTilde } from '../../shared/home-path'
import type { Platform } from '../../shared/platform'
import type { StorageKey } from '../../shared/storage'
import { paths } from '../paths'

export interface StorageFolders {
  measure: Record<StorageKey, string[]>
  open: Record<StorageKey, string>
  // The folders in open, with the home folder written as ~.
  places: Record<StorageKey, string>
}

export function storageFolders(platform: Platform): StorageFolders {
  const home = paths.realHome()
  const open: Record<StorageKey, string> = {
    worktrees: paths.worktreeRoot(),
    chats: paths.accountsRoot(),
    checkpoints: paths.userData(),
    claudeProjects: join(paths.claudeBase(), 'projects'),
    codexSessions: join(paths.codexBase(), 'sessions')
  }
  return {
    measure: {
      worktrees: [open.worktrees],
      chats: [open.chats],
      checkpoints: [paths.checkpointsDir(), paths.promptImagesDir()],
      claudeProjects: [open.claudeProjects],
      codexSessions: [open.codexSessions]
    },
    open,
    places: {
      worktrees: withTilde(open.worktrees, home, platform),
      chats: withTilde(open.chats, home, platform),
      checkpoints: withTilde(open.checkpoints, home, platform),
      claudeProjects: withTilde(open.claudeProjects, home, platform),
      codexSessions: withTilde(open.codexSessions, home, platform)
    }
  }
}
