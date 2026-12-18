import { spawnSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { scripts } from '../package.json'
import { onMac } from './fixtures/platform'

const lsregister =
  '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister'

it.runIf(onMac).each([
  {
    name: 'a failed package leaves the installed app untouched',
    packageStatus: 1,
    copyStatus: 0,
    unregisterStatus: 0,
    status: 1,
    calls: ['package like /Applications/Moly Lab.app']
  },
  {
    name: 'a successful copy registers the installed app',
    packageStatus: 0,
    copyStatus: 0,
    unregisterStatus: 0,
    status: 0,
    calls: [
      'package like /Applications/Moly Lab.app',
      'remove /Applications/Moly Lab.app',
      'copy dist/mac-arm64/Moly Lab.app /Applications/Moly Lab.app',
      '-u dist/mac-arm64/Moly Lab.app',
      '-f /Applications/Moly Lab.app'
    ]
  },
  {
    name: 'registers the installed app even when unregistering the dist copy fails',
    packageStatus: 0,
    copyStatus: 0,
    unregisterStatus: 1,
    status: 0,
    calls: [
      'package like /Applications/Moly Lab.app',
      'remove /Applications/Moly Lab.app',
      'copy dist/mac-arm64/Moly Lab.app /Applications/Moly Lab.app',
      '-u dist/mac-arm64/Moly Lab.app',
      '-f /Applications/Moly Lab.app'
    ]
  },
  {
    name: 'a failed copy registers nothing',
    packageStatus: 0,
    copyStatus: 1,
    unregisterStatus: 0,
    status: 1,
    calls: [
      'package like /Applications/Moly Lab.app',
      'remove /Applications/Moly Lab.app',
      'copy dist/mac-arm64/Moly Lab.app /Applications/Moly Lab.app'
    ]
  }
])('app:install: $name', ({ packageStatus, copyStatus, unregisterStatus, status, calls }) => {
  const command = scripts['app:install']
    .replace('npm run package:like --', 'package_app')
    .replace('rm -rf', 'remove_app')
    .replace('ditto ', 'copy_app ')
    .replaceAll(lsregister, 'register_app')

  expect(command).not.toMatch(/npm |rm |ditto/)
  expect(command).not.toContain(lsregister)

  const result = spawnSync(
    '/bin/sh',
    [
      '-c',
      `
package_app() { echo package like "$@"; return ${packageStatus}; }
remove_app() { echo remove "$@"; }
copy_app() { echo copy "$@"; return ${copyStatus}; }
register_app() { echo "$@"; if [ "$1" = -u ]; then return ${unregisterStatus}; fi; }
${command}
`
    ],
    { encoding: 'utf8' }
  )

  expect(result.error).toBeUndefined()
  expect(result.status).toBe(status)
  expect(result.stdout.trim().split('\n')).toEqual(calls)
})
