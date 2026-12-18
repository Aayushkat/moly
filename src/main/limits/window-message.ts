import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { t, tEnglish } from '../../renderer/src/strings/t'
import type { AiAccount } from '../../shared/types'
import type { Platform } from '../../shared/platform'
import type { CliCommand } from '../agents/cli-command'
import { modelArgs } from '../agents/session-title'
import { homeEnv, homeFolders } from '../env/home-env'
import { platform } from '../platform'
import { readClaudeAccessToken } from './claude-usage'
import { runWindowCli } from './window-cli'

export async function sendWindowMessage(
  account: AiAccount,
  o: {
    cli: CliCommand
    pathValue: string
    signal: AbortSignal
    tempRoot?: string
    platform?: Platform
    run?: typeof runWindowCli
    readToken?: typeof readClaudeAccessToken
  }
): Promise<void> {
  o.signal.throwIfAborted()
  const root = await mkdtemp(join(o.tempRoot ?? tmpdir(), 'moly-window-'))
  try {
    const cwd = join(root, 'work')
    const home = join(root, 'home')
    const on = o.platform ?? platform
    await mkdir(cwd)
    await mkdir(home)
    for (const folder of homeFolders(home, on, root)) await mkdir(folder, { recursive: true })
    const env: NodeJS.ProcessEnv = {
      PATH: o.pathValue,
      ...homeEnv(home, on, root),
      DISABLE_AUTOUPDATER: '1'
    }
    const prompt = tEnglish('prompts.startWindow')
    if (account.vendor !== 'claude') throw new Error(t('limits.windowStartFailed'))
    const token = await (o.readToken ?? readClaudeAccessToken)(
      account.configDir,
      undefined,
      o.signal
    )
    if (!token) throw new Error(t('limits.windowStartFailed'))
    env.CLAUDE_CONFIG_DIR = join(home, '.claude')
    await mkdir(env.CLAUDE_CONFIG_DIR)
    env.CLAUDE_CODE_OAUTH_TOKEN = token
    const args = ['--setting-sources', '', ...modelArgs('claude', 'haiku', prompt, on)]
    o.signal.throwIfAborted()
    await (o.run ?? runWindowCli)(o.cli, args, { cwd, env, signal: o.signal })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
