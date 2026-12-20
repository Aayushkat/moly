import { realpath } from 'node:fs/promises'
import { t } from '../../renderer/src/strings/t'
import { messageOf } from '../../shared/errors'
import type { Platform } from '../../shared/platform'
import {
  UPDATABLE_AGENTS,
  type CliUpdate,
  type CliUpdateStatus,
  type UpdatableAgent
} from '../../shared/types'
import type { StateStore } from '../store'
import {
  detectChannel,
  latestVersionCommand,
  parseBrewVersion,
  parseVersion,
  updateCommand,
  updateFailureReason,
  type ChannelCommand,
  type CliChannel
} from './cli-channel'
import { UPDATE_DEADLINE_MS, type ChannelRunner } from './channel-runner'
import type { CliCommand } from './cli-command'
import { lastLine } from './cli-installers'
import { takeUpdateLock } from './cli-update-lock'
import { checkDue, compareVersions, decideUpdate, type LatestVersion } from './cli-update-policy'

const TICK_MS = 60 * 60_000
// The lock is held through the update, stopping it at its deadline and reading the new version.
const LOCK_STALE_MS = 2 * UPDATE_DEADLINE_MS

export interface CliUpdaterDeps {
  platform: Platform
  store: Pick<StateStore, 'read' | 'update'>
  runner: ChannelRunner
  /** The login shell's env with ambient credentials dropped, read fresh. */
  shellEnv: () => Promise<NodeJS.ProcessEnv>
  /** The first `bin` on `pathValue`, Moly's own shims skipped. */
  findCli: (bin: string, pathValue: string) => Promise<CliCommand | null>
  readVersion: (agent: UpdatableAgent, cli: CliCommand, env: NodeJS.ProcessEnv) => Promise<string>
  minimumVersion: (agent: UpdatableAgent) => string
  /** A session of `agent` starts, works a turn or runs background work, or its CLI is being checked or installed. */
  busy: (agent: UpdatableAgent) => boolean
  /** New starts of `agent` wait until `settled` settles, at most `deadlineMs`. */
  holdStarts: (agent: UpdatableAgent, settled: Promise<unknown>, deadlineMs: number) => void
  onTurnEnd: (handler: () => void) => () => void
  /** Re-reads the CLI for the self-check notice. */
  refresh: (agent: UpdatableAgent) => Promise<unknown>
  /** Running sessions of `agent` move to the installed binary at their next idle. */
  releaseAtIdle: (agent: UpdatableAgent) => void
  /** Where the cross-run update locks live: the OS temp folder. */
  lockFolder: string
  /** The status after a check or update begins or ends. */
  publish: (status: CliUpdateStatus) => void
}

/** One CLI as found by a check, ready to update. */
interface Found {
  cli: CliCommand
  real: string
  channel: CliChannel
  installed: string
  latest: LatestVersion
  env: NodeJS.ProcessEnv
}

/**
 * Keeps Claude Code and Codex current through the channel each was installed with: checks each once a day,
 * updates only while no session of that agent is mid-turn, else waits for its sessions' next turn end.
 * What it learns is saved in AppState.cliUpdates; a failure is saved there and leaves the old version.
 */
export class CliUpdater {
  private timer: NodeJS.Timeout | null = null
  private stopTurnEnds: (() => void) | null = null
  private readonly running = new Map<UpdatableAgent, Promise<void>>()
  private readonly waiting = new Map<UpdatableAgent, Found>()
  private disposed = false

  constructor(private readonly deps: CliUpdaterDeps) {}

  /** Settles once the first check is done; failures are saved, never thrown. */
  start(): Promise<void> {
    this.timer = setInterval(() => {
      // The CLI may have been held by a self-check or an installer, which end with no turn.
      this.retryWaiting()
      void this.check()
    }, TICK_MS)
    this.stopTurnEnds = this.deps.onTurnEnd(() => this.retryWaiting())
    return this.check()
  }

  status(): CliUpdateStatus {
    return {
      updates: this.deps.store.read((state) => state.cliUpdates),
      running: [...this.running.keys()]
    }
  }

  /**
   * Checks both CLIs whatever the day's last check found; settles when the checks and any update end.
   * Rejects while the switch is off.
   */
  async checkNow(): Promise<CliUpdateStatus> {
    if (!this.enabled()) throw new Error(t('cliUpdate.switchedOff'))
    // A check or update already running ended before this one starts, so it is never joined.
    await Promise.all(this.running.values())
    await this.check(true)
    return this.status()
  }

  async dispose(): Promise<void> {
    this.disposed = true
    if (this.timer) clearInterval(this.timer)
    this.stopTurnEnds?.()
    this.waiting.clear()
    await this.deps.runner.dispose()
    await Promise.all(this.running.values())
  }

  private async check(force = false): Promise<void> {
    await Promise.all(
      UPDATABLE_AGENTS.map((agent) =>
        this.due(agent, force) ? this.once(agent, () => this.checkOne(agent)) : undefined
      )
    )
  }

  // Decided before a check counts as running, so a tick with nothing due publishes nothing.
  private due(agent: UpdatableAgent, force: boolean): boolean {
    if (!this.enabled()) {
      this.waiting.delete(agent)
      return false
    }
    const { checkedAt } = this.deps.store.read((state) => state.cliUpdates[agent])
    return force || checkDue(checkedAt, Date.now())
  }

  private retryWaiting(): void {
    for (const [agent, found] of this.waiting) {
      if (this.deps.busy(agent) || this.running.has(agent)) continue
      this.waiting.delete(agent)
      if (this.enabled()) void this.once(agent, () => this.update(agent, found))
    }
  }

  // One check or update per agent at a time; a call while one runs joins it. A failure is saved, never thrown.
  private once(agent: UpdatableAgent, work: () => Promise<void>): Promise<void> {
    const existing = this.running.get(agent)
    if (existing) return existing
    if (this.disposed) return Promise.resolve()
    const run = work()
      .catch((error: unknown) => {
        if (this.disposed) return
        const at = new Date().toISOString()
        this.save(agent, { checkedAt: at, failure: { at, reason: messageOf(error) } })
      })
      .finally(() => {
        this.running.delete(agent)
        this.publish()
      })
    this.running.set(agent, run)
    this.publish()
    return run
  }

  private async checkOne(agent: UpdatableAgent): Promise<void> {
    const { latest: known } = this.deps.store.read((state) => state.cliUpdates[agent])
    const env = updateEnv(await this.deps.shellEnv())
    const cli = await this.deps.findCli(agent, env['PATH'] ?? '')
    if (cli === null) {
      // Not installed: asked again tomorrow, not at every tick.
      this.save(agent, { checkedAt: new Date().toISOString() })
      return
    }
    // A Windows npm launcher is read and replaced by node and the package's script; the script shows the channel.
    const found = cli.args[0] ?? cli.command
    const real = await realpath(found)
    const channel = detectChannel(agent, found, real, this.deps.platform)
    const installed = await this.deps.readVersion(agent, cli, env)
    const latest = await this.latest(agent, channel, cli, env)
    if (this.disposed) return
    this.waiting.delete(agent)
    this.save(agent, {
      checkedAt: new Date().toISOString(),
      latest: latest.kind === 'known' ? latest.version : known
    })
    const decision = decideUpdate({
      enabled: true,
      updatable: updateCommand(agent, channel) !== null,
      installed,
      latest,
      minimum: this.deps.minimumVersion(agent),
      busy: this.deps.busy(agent)
    })
    const next = { cli, real, channel, installed, latest, env }
    if (decision === 'wait') this.waiting.set(agent, next)
    if (decision === 'update') await this.update(agent, next)
  }

  private async latest(
    agent: UpdatableAgent,
    channel: CliChannel,
    cli: CliCommand,
    env: NodeJS.ProcessEnv
  ): Promise<LatestVersion> {
    const command = latestVersionCommand(agent, channel)
    if (command === null) return { kind: 'unreported' }
    const end = await this.runCommand(command, cli, env)
    if ('reason' in end) throw new Error(end.reason)
    if (end.code !== 0)
      throw new Error(lastLine(end.stderr) ?? t('cliUpdate.lookupExitCode', { code: end.code }))
    const version =
      channel.kind === 'brew'
        ? parseBrewVersion(end.stdout, channel.cask)
        : parseVersion(end.stdout)
    if (version === null) throw new Error(t('cliUpdate.unreadableLatest'))
    return { kind: 'known', version }
  }

  private async update(agent: UpdatableAgent, found: Found): Promise<void> {
    const { cli, real, channel, installed, latest, env } = found
    const command = updateCommand(agent, channel)
    if (command === null) return
    const release = await takeUpdateLock(this.deps.lockFolder, real, LOCK_STALE_MS)
    // Another Moly run is updating this CLI; the next day's check sees what it left.
    if (release === null) return
    const settled = Promise.withResolvers<void>()
    let version: string
    try {
      // A session may have started while the lock was taken. Starts are held in the same tick this check
      // passes, so none lands on the CLI being replaced.
      if (this.deps.busy(agent)) {
        this.waiting.set(agent, found)
        return
      }
      this.deps.holdStarts(agent, settled.promise, LOCK_STALE_MS)
      const end = await this.runCommand(command, cli, env)
      if ('reason' in end) throw new Error(end.reason)
      if (end.code !== 0) throw new Error(updateFailureReason(channel, end.code, end.stderr))
      version = await this.deps.readVersion(agent, cli, env)
    } finally {
      settled.resolve()
      await release()
    }
    if (this.disposed) return
    const minimum = this.deps.minimumVersion(agent)
    if (compareVersions(version, minimum) < 0)
      throw new Error(t('cliUpdate.belowMinimum', { version, minimum }))
    if (version === installed) {
      this.save(agent, { failure: null })
      return
    }
    this.save(agent, {
      latest: latest.kind === 'known' ? latest.version : version,
      updatedAt: new Date().toISOString(),
      failure: null
    })
    // The update is done and saved; what follows cannot make it a failure.
    try {
      this.deps.releaseAtIdle(agent)
      await this.deps.refresh(agent)
    } catch (error) {
      console.error('Moving sessions to the updated CLI failed', messageOf(error))
    }
  }

  private async runCommand(
    { tool, args }: ChannelCommand,
    cli: CliCommand,
    env: NodeJS.ProcessEnv
  ): ReturnType<ChannelRunner['run']> {
    const program = tool === 'cli' ? cli : await this.deps.findCli(tool, env['PATH'] ?? '')
    if (program === null) throw new Error(t('cliUpdate.toolMissing', { tool }))
    return this.deps.runner.run(program, args, env)
  }

  private publish(): void {
    if (!this.disposed) this.deps.publish(this.status())
  }

  private enabled(): boolean {
    return this.deps.store.read((state) => state.settings.keepAgentsUpdated)
  }

  private save(agent: UpdatableAgent, change: Partial<CliUpdate>): void {
    this.deps.store.update((draft) => {
      draft.cliUpdates[agent] = { ...draft.cliUpdates[agent], ...change }
    })
  }
}

// Agents run with the CLIs' own updater off; the update command is the one place it must run.
function updateEnv(shellEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env = { ...shellEnv }
  delete env['DISABLE_AUTOUPDATER']
  return env
}
