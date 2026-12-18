import {
  INSTALL_STEPS,
  type InstallPaths,
  type Journal
} from '../../src/main/self-update/install-plan'

// The journal an install starts from.
export function newJournal(o: { commit: string; paths: InstallPaths; helper: number }): Journal {
  return { ...o, phase: 'install', pending: [...INSTALL_STEPS] }
}
