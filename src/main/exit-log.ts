import { app } from 'electron'
import { appendFileSync, mkdirSync, readFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { t } from '../renderer/src/strings/t'
import { paths } from './paths'
import { processExitLine, testCopyCrashLine } from './presence'
import { appendRotating } from './rotating-log'

const restartProblemsFile = (): string => join(paths.userData(), 'restart-problems.jsonl')
const restartProblemLimit = 50

// Set by installExitLog once stdout or stderr reports an error; recordExit then writes only to the file.
let consoleLost = false

// console.error throws only while formatting a detail (a throwing getter, a revoked proxy); the
// file already holds the line, so the echo is skipped rather than escaping from a process listener.
function echo(...line: unknown[]): void {
  if (consoleLost) return
  try {
    console.error(...line)
  } catch {
    return
  }
}

export function recordExit(message: string, detail?: unknown): void {
  const text = detail instanceof Error ? (detail.stack ?? detail.message) : detail
  try {
    mkdirSync(paths.userData(), { recursive: true })
    appendRotating(
      join(paths.userData(), 'exit.log'),
      `${new Date().toISOString()} ${message}${text === undefined ? '' : ` ${String(text)}`}\n`
    )
  } catch (error) {
    echo('Writing the exit log failed', error)
  }
  if (detail === undefined) echo(message)
  else echo(message, detail)
}

type ExitLogProcess = NodeJS.EventEmitter & {
  stdout: NodeJS.EventEmitter
  stderr: NodeJS.EventEmitter
}

// A launch from the Dock or `open` discards stdout, so the lines also go to a file in the user data
// folder. The exit listeners only write to the log and never change how the app ends.
//
// The stream listeners do change it: without a terminal, a console write fails with `write EIO`
// as an 'error' event after console.error returned. Unhandled, it became an uncaught exception
// whose recordExit wrote to the console again, a loop that filled hundreds of megabytes a minute.
// Any error on stdout or stderr means the console can no longer be written, so it switches the
// echo off for good and ends nothing; the failure itself adds no entry, as it would come back
// with every later console write.
export function installExitLog(proc: ExitLogProcess): void {
  const onConsoleError = (): void => {
    consoleLost = true
  }
  proc.stdout.on('error', onConsoleError)
  proc.stderr.on('error', onConsoleError)
  proc.on('uncaughtExceptionMonitor', (error: unknown, origin: string) => {
    recordExit(`Uncaught exception (${origin})`, error)
  })
  proc.on('unhandledRejection', (reason: unknown) => {
    recordExit('Unhandled rejection', reason)
  })
  proc.on('exit', (code: number) => {
    recordExit(`${processExitLine} ${code}`)
  })
  app.on('render-process-gone', (_event, _contents, details) => {
    recordExit(`Renderer process gone: ${details.reason} (exit code ${details.exitCode})`)
  })
  app.on('child-process-gone', (_event, details) => {
    recordExit(`${details.type} process gone: ${details.reason} (exit code ${details.exitCode})`)
  })
  app.on('will-quit', () => {
    recordExit('Quitting (application menu, a signal or the system)')
  })
}

// Electron shows a native error dialog for an uncaught exception only while nothing listens for it.
// A hidden test copy must fail its run instead of leaving that dialog on the author's screen; the
// installed app keeps the dialog so a real crash stays visible. installExitLog logs the error itself.
export function exitTestCopyOnUncaughtException(proc: NodeJS.EventEmitter): void {
  proc.on('uncaughtException', () => {
    recordExit(testCopyCrashLine)
    app.exit(1)
  })
}

export function recordRestartProblem(message: string): void {
  try {
    mkdirSync(paths.userData(), { recursive: true })
    let lines = 0
    try {
      lines = readFileSync(restartProblemsFile(), 'utf8').trimEnd().split('\n').length
    } catch (cause) {
      if (!(cause instanceof Error && 'code' in cause && cause.code === 'ENOENT')) throw cause
    }
    if (lines >= restartProblemLimit) return
    appendFileSync(restartProblemsFile(), `${JSON.stringify(message)}\n`, { mode: 0o600 })
  } catch (cause) {
    throw new Error(t('restart.problemsSaveFailed'), { cause })
  }
}

export function readRestartProblems(): string[] {
  try {
    const messages = readFileSync(restartProblemsFile(), 'utf8')
      .trimEnd()
      .split('\n')
      .map((line): string => {
        const message: unknown = JSON.parse(line)
        if (typeof message !== 'string') throw new TypeError(line)
        return message
      })
    return [...new Set(messages)]
  } catch (cause) {
    if (cause instanceof Error && 'code' in cause && cause.code === 'ENOENT') return []
    throw new Error(t('restart.problemsReadFailed'), { cause })
  }
}

export function clearRestartProblems(): void {
  try {
    unlinkSync(restartProblemsFile())
  } catch (cause) {
    if (cause instanceof Error && 'code' in cause && cause.code === 'ENOENT') return
    throw new Error(t('restart.problemsReadFailed'), { cause })
  }
}
