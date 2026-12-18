import { t } from '../../renderer/src/strings/t'
import type { Platform } from '../../shared/platform'

// How a project's commands start. On Windows npm, npx, pnpm and yarn are .cmd files Node will not
// spawn without a shell, so every command goes through Git Bash, which finds the sh twin beside each.
export interface CommandShell {
  platform: Platform
  // The accepted <git>\bin\bash.exe on Windows, null when none was found; unused on macOS.
  bash: string | null
}

const BARE_WORD = /^[\w@%+=:,./-]+$/

// `-c` alone, not a login shell: no profile changes the folder or PATH. The folder is the spawn's cwd.
function windowsBash(text: string, shell: CommandShell): string[] {
  if (shell.bash === null) throw new Error(t('errors.gitBashMissing'))
  return [shell.bash, '-c', text]
}

/** The author's own shell text, which may chain commands or set variables. */
export function shellCommand(text: string, shell: CommandShell): string[] {
  return shell.platform === 'windows' ? windowsBash(text, shell) : ['/bin/sh', '-c', text]
}

/** A command already split into words; on Windows each word reaches the program as on macOS, where no shell reads it. */
export function wordsCommand(words: readonly string[], shell: CommandShell): string[] {
  return shell.platform === 'windows'
    ? windowsBash(words.map(bashWord).join(' '), shell)
    : [...words]
}

/** One word as bash reads it literally. */
export function bashWord(word: string): string {
  return BARE_WORD.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`
}

// Should anything make Git Bash read /etc/profile (a login start, a user's BASH_ENV), CHERE_INVOKING keeps it
// in the worktree instead of moving to the home folder, where an install would land.
export function commandEnv(env: NodeJS.ProcessEnv, platform: Platform): NodeJS.ProcessEnv {
  return platform === 'windows' ? { ...env, CHERE_INVOKING: '1' } : env
}
