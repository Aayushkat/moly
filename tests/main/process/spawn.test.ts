import { once } from 'node:events'
import { describe, expect, it } from 'vitest'
import { runFile, runFileBytes, spawnProcess } from '../../../src/main/process/spawn'

const node = process.execPath
const printOk = ['-e', 'process.stdout.write("ok")']

describe('runFile', () => {
  it('resolves with text output', async () => {
    await expect(runFile(node, printOk)).resolves.toEqual({ stdout: 'ok', stderr: '' })
  })

  it('resolves with bytes from runFileBytes', async () => {
    const { stdout } = await runFileBytes(node, printOk)
    expect(Buffer.isBuffer(stdout)).toBe(true)
    expect(stdout.toString()).toBe('ok')
  })
})

describe.runIf(process.platform === 'darwin')('spawnProcess on the Mac', () => {
  it('makes a detached child lead its own process group', async () => {
    const child = spawnProcess(node, ['-e', 'setTimeout(() => {}, 10_000)'], {
      detached: true,
      stdio: 'ignore'
    })
    try {
      await once(child, 'spawn')
      const { stdout } = await runFile('ps', ['-o', 'pgid=', '-p', String(child.pid)])
      expect(Number(stdout.trim())).toBe(child.pid)
    } finally {
      child.kill()
    }
  })
})
