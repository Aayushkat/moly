import { spawnProcess } from '../process/spawn'
import type { AccountKind } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { cleanAmbientEnv } from '../env-hygiene'
import { platform } from '../platform'
import { cliArgv, type CliCommand } from '../agents/cli-command'
import { stopProcessTree } from '../process/stop-tree'
import { cliName, readSignInPage, signInCommand, type SignInExit, type SignInPage } from './sign-in'

export interface SignInRun {
  readonly page: Promise<SignInPage | null>
  readonly exit: Promise<SignInExit>
  readonly pid?: number
  writeLine(line: string): Promise<void>
  stop(): Promise<void>
}

export function startSignIn(
  kind: AccountKind,
  cli: CliCommand,
  dir: string,
  baseEnv: NodeJS.ProcessEnv,
  ghToken?: string
): SignInRun {
  const command = signInCommand(kind, dir, platform, ghToken !== undefined)
  const name = cliName(kind)
  const page = Promise.withResolvers<SignInPage | null>()
  const exit = Promise.withResolvers<SignInExit>()
  const child = spawnProcess(...cliArgv(cli, command.args), {
    env: { ...cleanAmbientEnv(baseEnv), ...command.env },
    detached: true,
    stdio: [command.stdin, 'pipe', 'pipe']
  })
  const tails = { stdout: '', stderr: '' }
  let pageSettled = false
  let stopping: Promise<void> | undefined
  const stop = (): Promise<void> => (stopping ??= stopProcessTree(child))
  // The caller awaits stop too, including any rejection; automatic shutdown must not leak one.
  const stopInBackground = (): void => {
    void stop().catch(() => undefined)
  }
  const settlePage = (value: SignInPage | null, error?: Error): void => {
    if (pageSettled) return
    pageSettled = true
    clearTimeout(timer)
    if (error) {
      page.reject(error)
      stopInBackground()
    } else page.resolve(value)
  }
  const timer = setTimeout(
    () => settlePage(null, new Error(t('errors.signInUnreadable', { bin: name }))),
    30_000
  )
  const readers: (() => void)[] = []
  for (const streamName of ['stdout', 'stderr'] as const) {
    const stream = child[streamName]
    if (!stream) continue
    stream.setEncoding('utf8')
    const onData = (text: string): void => {
      const bytes = Buffer.from(tails[streamName] + text)
      let offset = Math.max(0, bytes.length - 64 * 1024)
      while (offset < bytes.length && (bytes[offset] & 0xc0) === 0x80) offset++
      tails[streamName] = bytes.toString('utf8', offset)
      if (pageSettled || (command.pageStream !== 'any' && streamName !== command.pageStream)) return
      try {
        const found = readSignInPage(kind, tails[streamName])
        if (found) settlePage(found)
      } catch (error) {
        settlePage(
          null,
          error instanceof Error ? error : new Error(t('errors.signInUnreadable', { bin: name }))
        )
      }
    }
    const onError = (): void => {
      stream.off('data', onData)
    }
    stream.on('data', onData)
    stream.on('error', onError)
    readers.push(() => {
      stream.off('data', onData)
      stream.off('error', onError)
    })
  }
  // Without a listener an EPIPE on stdin would throw; writeLine reads the stream's writable state.
  const onInputError = (): void => {}
  child.stdin?.on('error', onInputError)
  if (ghToken !== undefined) child.stdin?.end(`${ghToken}\n`)
  const onError = (): void => settlePage(null, new Error(t('errors.signInLaunch', { bin: name })))
  child.on('error', onError)
  child.once('exit', stopInBackground)
  child.once('close', (code, signal) => {
    settlePage(null)
    for (const remove of readers) remove()
    child.stdin?.off('error', onInputError)
    child.off('error', onError)
    child.off('exit', stopInBackground)
    exit.resolve({ code, signal, tails: { ...tails } })
  })
  return {
    pid: child.pid,
    page: page.promise,
    exit: exit.promise,
    stop,
    async writeLine(line) {
      const input = child.stdin
      const error = (): Error => new Error(t('errors.signInInput', { bin: name }))
      if (!input?.writable) throw error()
      await new Promise<void>((resolve, reject) => {
        input.write(line, (failure) => (failure ? reject(error()) : resolve()))
      })
    }
  }
}
