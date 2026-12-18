import { expect, it } from 'vitest'
import { connectionSnippet } from '../../src/main/outside-apps/snippet'

it.each(['claude', 'chatgpt'] as const)(
  'builds escaped %s stdio fields without a shell or token argument',
  (kind) => {
    const executable = '/Applications/Moly Lab.app/Contents/MacOS/Moly Lab'
    const bridge = '/app path/"quoted"/outside-apps-bridge.js'
    const data = '/user data/"quoted"'
    const result = JSON.parse(connectionSnippet(kind, executable, bridge, data, 'secret'))
    const config = kind === 'claude' ? result.mcpServers.moly : result
    expect(config).toEqual({
      command: executable,
      args: [bridge],
      env: {
        ELECTRON_RUN_AS_NODE: '1',
        MOLY_OUTSIDE_APPS_ADDRESS_FILE: `${data}/outside-apps.json`,
        MOLY_OUTSIDE_APPS_TOKEN: 'secret'
      }
    })
    expect(config.args).not.toContain('secret')
  }
)
