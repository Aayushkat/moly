// Every sample here is written from the documented output of ConvertTo-Json -Compress, not recorded on
// Windows; the real output is confirmed by hand on Windows.
import { describe, expect, it, vi } from 'vitest'
import { en } from '../../../src/renderer/src/strings/en'
import {
  PROCESS_TABLE_SCRIPT,
  ProcessTableError,
  identityIn,
  parseProcessTable,
  processTableCommand,
  readProcessTable,
  type ReadDeps
} from '../../../src/main/process/process-table'

const OWN = 4100
const SECRET = 'node agent.js --token=sk-sample-secret'
// Windows PowerShell 5.1 escapes < > ' & as \u003c-style sequences and control characters as \t, \n.
const table = String.raw`[{"p":0,"pp":0,"c":null,"l":null},{"p":4,"pp":0,"c":null,"l":null},{"p":900,"pp":4,"c":1763625600123,"l":null},{"p":4100,"pp":900,"c":1763625601000,"l":"C:\\Program Files\\Moly Lab\\Moly Lab.exe"},{"p":5200,"pp":4100,"c":"1763625602500","l":"node agent.js --token=sk-sample-secret"},{"p":5300,"pp":4100,"c":1763625603000,"l":"cmd.exe /c \"a \u003c b\"\tnext\nline"}]`

function unreadable(run: () => unknown): ProcessTableError {
  try {
    run()
  } catch (error) {
    expect(error).toBeInstanceOf(ProcessTableError)
    const message = (error as Error).message
    expect(message).toBe(en.errors.processTableUnreadable)
    expect(message).not.toContain('sk-sample-secret')
    return error as ProcessTableError
  }
  throw new Error('expected ProcessTableError')
}

describe('parseProcessTable', () => {
  it('indexes rows by pid and by parent, skipping processes without a start time', () => {
    const parsed = parseProcessTable(table, OWN)
    expect([...parsed.rows.keys()]).toEqual([900, OWN, 5200, 5300])
    expect(parsed.children.get(OWN)?.map((row) => row.pid)).toEqual([5200, 5300])
    expect(parsed.children.get(4)?.map((row) => row.pid)).toEqual([900])
    expect(parsed.rows.get(900)).toEqual({
      pid: 900,
      parentPid: 4,
      startedAt: 1763625600123,
      commandLine: null
    })
    expect(identityIn(parsed, 5200)).toEqual({ pid: 5200, startedAt: 1763625602500 })
    expect(identityIn(parsed, 4)).toBeNull()
    expect(identityIn(parsed, 7777)).toBeNull()
  })

  it('reads a start time written as a number or as a numeric string the same way', () => {
    const asNumber = parseProcessTable('{"p":4100,"pp":1,"c":1763625601000,"l":null}', OWN)
    const asString = parseProcessTable('{"p":4100,"pp":1,"c":"1763625601000","l":null}', OWN)
    expect(identityIn(asString, OWN)).toEqual(identityIn(asNumber, OWN))
    expect(identityIn(asNumber, OWN)).toEqual({ pid: OWN, startedAt: 1763625601000 })
  })

  it('reads a lone object, as PowerShell 5.1 prints a one-row pipeline', () => {
    const parsed = parseProcessTable(JSON.stringify({ p: OWN, pp: 1, c: 5, l: 'x' }), OWN)
    expect([...parsed.rows.values()]).toEqual([
      { pid: OWN, parentPid: 1, startedAt: 5, commandLine: 'x' }
    ])
  })

  it('accepts a leading BOM and trailing CRLF and keeps escaped, tab and newline text', () => {
    const parsed = parseProcessTable(`\uFEFF${table}\r\n`, OWN)
    expect(parsed.rows.get(5300)?.commandLine).toBe('cmd.exe /c "a < b"\tnext\nline')
  })

  it.each([
    ['empty output', ''],
    ['output cut mid-row', table.slice(0, table.indexOf('sk-sample-secret') + 8)],
    ['a line that is not JSON', `WARNING: ${SECRET}`],
    ['a string pid', JSON.stringify([{ p: String(OWN), pp: 1, c: 5, l: SECRET }])],
    ['a negative start time', JSON.stringify([{ p: OWN, pp: 1, c: -62135596800000, l: SECRET }])]
  ])('refuses %s without echoing it', (_name, output) => {
    const error = unreadable(() => parseProcessTable(output, OWN))
    expect(error.cause).toBeUndefined()
  })

  it('refuses a table that does not list Moly Lab itself', () => {
    unreadable(() => parseProcessTable(table, 1))
  })
})

describe('processTableCommand', () => {
  it('runs Windows PowerShell from SystemRoot with the script encoded as UTF-16LE', () => {
    const { command, args } = processTableCommand({ SystemRoot: 'D:\\Win' })
    expect(command).toBe('D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    expect(args.slice(0, -1)).toEqual([
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand'
    ])
    expect(Buffer.from(args.at(-1) ?? '', 'base64').toString('utf16le')).toBe(PROCESS_TABLE_SCRIPT)
  })

  it('falls back to C:\\Windows without SystemRoot', () => {
    expect(processTableCommand({}).command).toBe(
      'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
    )
  })
})

describe('readProcessTable', () => {
  const deps = (run: () => Promise<{ stdout: string }>): ReadDeps => ({
    run: vi.fn(run),
    env: { SystemRoot: 'C:\\Windows' },
    ownPid: OWN
  })

  it('runs with a 10 s timeout and a 16 MB cap', async () => {
    const reader = deps(async () => ({ stdout: table }))
    const parsed = await readProcessTable(reader)
    expect(parsed.rows.size).toBe(4)
    expect(reader.run).toHaveBeenCalledWith(
      expect.stringMatching(/powershell\.exe$/),
      expect.any(Array),
      { timeout: 10_000, maxBuffer: 16 * 1024 * 1024 }
    )
  })

  it('turns a failed run into ProcessTableError without the output it captured', async () => {
    const failure = Object.assign(new Error('stdout maxBuffer length exceeded'), {
      code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
      stdout: SECRET
    })
    const error: unknown = await readProcessTable(deps(() => Promise.reject(failure))).catch(
      (caught: unknown) => caught
    )
    expect(error).toBeInstanceOf(ProcessTableError)
    expect((error as Error).message).toBe(en.errors.processTableUnreadable)
    expect((error as Error).cause).toMatchObject({
      message: 'stdout maxBuffer length exceeded',
      code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
    })
    expect(JSON.stringify((error as Error).cause)).not.toContain('sk-sample-secret')
  })

  it('shares one read between overlapping calls and reads again once it settled', async () => {
    let finish: (value: { stdout: string }) => void = () => undefined
    const reader = deps(() => new Promise((resolve) => (finish = resolve)))
    const first = readProcessTable(reader)
    const second = readProcessTable(reader)
    finish({ stdout: table })
    expect(await first).toBe(await second)
    expect(reader.run).toHaveBeenCalledTimes(1)
    const third = readProcessTable(reader)
    finish({ stdout: table })
    await third
    expect(reader.run).toHaveBeenCalledTimes(2)
  })
})
