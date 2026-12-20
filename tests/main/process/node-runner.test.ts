import { expect, it } from 'vitest'
import { nodeRunner } from '../../../src/main/process/node-runner'

const MAC_APP = '/Applications/Moly Lab.app/Contents/MacOS/Moly Lab'

it('runs Node-mode children from the Helper on the installed Mac app', () => {
  expect(nodeRunner(true, true, MAC_APP)).toBe(
    '/Applications/Moly Lab.app/Contents/Frameworks/Moly Lab Helper.app/Contents/MacOS/Moly Lab Helper'
  )
})

it.each([
  [
    'a run from source on a Mac',
    true,
    false,
    '/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'
  ],
  ['the installed Windows app', false, true, 'C:\\Program Files\\Moly Lab\\Moly Lab.exe'],
  [
    'a run from source on Windows',
    false,
    false,
    'C:\\repo\\node_modules\\electron\\dist\\electron.exe'
  ]
] as const)('keeps the executable itself for %s', (_case, mac, packaged, execPath) => {
  expect(nodeRunner(mac, packaged, execPath)).toBe(execPath)
})
