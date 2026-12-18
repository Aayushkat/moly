import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

const eslint = new ESLint()

async function ruleIds(code: string, filePath: string): Promise<(string | null)[]> {
  const [result] = await eslint.lintText(code, { filePath })
  return result.messages.map((message) => message.ruleId)
}

describe('platform lint rule', () => {
  it.each([
    ["export const mac = process.platform === 'darwin'\n", 'src/main/x.ts'],
    ['const { platform } = process\nexport { platform }\n', 'src/main/x.ts'],
    ['export const name = navigator.platform\n', 'src/renderer/src/x.ts'],
    ['export const hints = navigator.userAgentData\n', 'src/renderer/src/x.ts'],
    ["import os from 'node:os'\nexport const name = os.type()\n", 'src/main/x.ts']
  ])('flags a system read in %j', async (code, filePath) => {
    expect(await ruleIds(code, filePath)).toEqual(['no-restricted-properties'])
  })

  it('flags importing platform from node:os', async () => {
    const code = "import { platform } from 'node:os'\nexport const name = platform()\n"
    expect(await ruleIds(code, 'src/main/x.ts')).toEqual(['no-restricted-imports'])
  })

  it.each(['src/main/platform.ts', 'src/preload/index.ts', 'tests/x.test.ts'])(
    'allows the read in %s',
    async (filePath) => {
      expect(await ruleIds("export const mac = process.platform === 'darwin'\n", filePath)).toEqual(
        []
      )
    }
  )
})

describe('process start lint rule', () => {
  const start = "import { spawn } from 'node:child_process'\nexport const run = spawn\n"

  it.each(['src/main/x.ts', 'src/main/platform.ts'])(
    'flags child_process in %s',
    async (filePath) => {
      expect(await ruleIds(start, filePath)).toEqual(['no-restricted-imports'])
    }
  )

  it.each(['src/main/process/spawn.ts', 'tests/x.test.ts'])(
    'allows child_process in %s',
    async (filePath) => {
      expect(await ruleIds(start, filePath)).toEqual([])
    }
  )

  it('keeps the system read rule in the spawn module', async () => {
    const code = "export const mac = process.platform === 'darwin'\n"
    expect(await ruleIds(code, 'src/main/process/spawn.ts')).toEqual(['no-restricted-properties'])
  })
})
