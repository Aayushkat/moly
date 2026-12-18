import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import {
  commandEnv,
  shellCommand,
  wordsCommand,
  type CommandShell
} from '../../src/main/orchestrator/command-shell'
import { t } from '../../src/renderer/src/strings/t'
import { bashWord } from '../../src/shared/bash-word'

const bash = 'C:\\Program Files\\Git\\bin\\bash.exe'
const mac: CommandShell = { platform: 'mac', bash: null }
const windows: CommandShell = { platform: 'windows', bash }
const noBash: CommandShell = { platform: 'windows', bash: null }

describe('the author’s shell text', () => {
  const text = 'npm ci && npm run build'

  it('goes to /bin/sh on macOS and to Git Bash on Windows', () => {
    expect(shellCommand(text, mac)).toEqual(['/bin/sh', '-c', text])
    expect(shellCommand(text, windows)).toEqual([bash, '-c', text])
  })
})

describe('a command split into words', () => {
  const words = ['npm', 'test', '--', '--maxWorkers=2']

  it('keeps its argv on macOS and becomes one bash line on Windows', () => {
    expect(wordsCommand(words, mac)).toEqual(words)
    expect(wordsCommand(words, windows)).toEqual([bash, '-c', 'npm test -- --maxWorkers=2'])
  })

  it('keeps a re-run’s pattern literal on Windows', () => {
    const rerun = ['npm', 'run', 'test', '--', 'src/a.test.ts', '-t', "^renders it's $HOME (x)$"]
    expect(wordsCommand(rerun, windows).at(-1)).toBe(
      "npm run test -- src/a.test.ts -t '^renders it'\\''s $HOME (x)$'"
    )
  })
})

it.each(['a b', '*.ts', 'a&b', 'say "hi"', 'C:\\dir', '$HOME', ''])(
  'quotes %j for bash',
  (word) => {
    expect(bashWord(word)).toMatch(/^'.*'$/)
  }
)

it('leaves plain words bare', () => {
  expect(bashWord('--maxWorkers=2')).toBe('--maxWorkers=2')
  expect(bashWord('@scope/pkg')).toBe('@scope/pkg')
})

it('reads back every awkward word unchanged through a real bash', () => {
  const words = ["it's", '$HOME', '`id`', '*', 'a b', '\\n', '"', "'", '!x', '', 'ü', '(a|b)$']
  const printed = execFileSync(
    '/bin/bash',
    ['-c', `printf '%s\\n' ${words.map(bashWord).join(' ')}`],
    { encoding: 'utf8' }
  )
  expect(printed).toBe(words.map((word) => `${word}\n`).join(''))
})

it('says Git Bash is missing on Windows without it', () => {
  expect(() => shellCommand('npm ci', noBash)).toThrow(t('errors.gitBashMissing'))
  expect(() => wordsCommand(['npm', 'test'], noBash)).toThrow(t('errors.gitBashMissing'))
})

it('keeps Git Bash in the folder it starts in on Windows only', () => {
  expect(commandEnv({ A: '1' }, 'windows')).toEqual({ A: '1', CHERE_INVOKING: '1' })
  expect(commandEnv({ A: '1' }, 'mac')).toEqual({ A: '1' })
})
