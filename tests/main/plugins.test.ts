import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { listInstalledPlugins, validateOverlay, withPlugin } from '../../src/main/plugins'

vi.mock('electron', () => ({ app: { getPath: () => '/app/data' } }))

let base: string
const plugin = 'toolbox@claude-plugins-official'

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'moly-plugins-'))
  await mkdir(join(base, 'plugins'))
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(base, { recursive: true, force: true })
})

describe('listInstalledPlugins', () => {
  it('returns installed ids with their base enabled state', async () => {
    const installed = JSON.stringify({
      version: 2,
      plugins: { [plugin]: [{}], off: [{}], unset: [{}] }
    })
    const settings = JSON.stringify({
      enabledPlugins: { [plugin]: true, off: false, absent: true }
    })
    await writeFile(join(base, 'plugins/installed_plugins.json'), installed)
    await writeFile(join(base, 'settings.json'), settings)
    vi.stubEnv('MOLY_CLAUDE_BASE', base)
    vi.stubEnv('CLAUDE_CONFIG_DIR', join(base, 'wrong-account'))

    expect(await listInstalledPlugins()).toEqual([
      { id: plugin, enabledInBase: true },
      { id: 'off', enabledInBase: false },
      { id: 'unset', enabledInBase: false }
    ])
    expect(await listInstalledPlugins(base)).toEqual(await listInstalledPlugins())
  })

  it('reads enabledPlugins given as an array like the config screen', async () => {
    await writeFile(
      join(base, 'plugins/installed_plugins.json'),
      JSON.stringify({ plugins: { [plugin]: [{}], off: [{}] } })
    )
    await writeFile(join(base, 'settings.json'), JSON.stringify({ enabledPlugins: [plugin] }))
    expect(await listInstalledPlugins(base)).toEqual([
      { id: plugin, enabledInBase: true },
      { id: 'off', enabledInBase: false }
    ])
  })

  it('returns no installed plugins when the files are missing', async () => {
    expect(await listInstalledPlugins(base)).toEqual([])
  })

  it('defaults base state to off when settings are missing', async () => {
    await writeFile(
      join(base, 'plugins/installed_plugins.json'),
      JSON.stringify({ plugins: { [plugin]: [] } })
    )
    expect(await listInstalledPlugins(base)).toEqual([{ id: plugin, enabledInBase: false }])
  })

  it.each(['plugins/installed_plugins.json', 'settings.json'])(
    'reports invalid JSON in %s without echoing its contents',
    async (file) => {
      await writeFile(join(base, file), '{"secret":"tok-1", broken')
      await expect(listInstalledPlugins(base)).rejects.toThrow(
        `Could not read plugin configuration: ${join(base, file)}`
      )
    }
  )

  it.each([
    ['plugins/installed_plugins.json', 'null'],
    ['plugins/installed_plugins.json', '[]'],
    ['plugins/installed_plugins.json', '{"plugins":[]}']
  ])('rejects an invalid plugin configuration in %s: %s', async (file, content) => {
    await writeFile(join(base, file), content)
    await expect(listInstalledPlugins(base)).rejects.toThrow('Could not read plugin configuration:')
  })

  it('reports a settings file that cannot be read', async () => {
    await mkdir(join(base, 'settings.json'))
    await expect(listInstalledPlugins(base)).rejects.toThrow(
      `Could not read plugin configuration: ${join(base, 'settings.json')}`
    )
  })
})

describe('validateOverlay', () => {
  it('accepts installed ids and an empty overlay', () => {
    const overlay = { disabled: [plugin], enabled: ['other'] }
    expect(validateOverlay(overlay, [plugin, 'other'])).toEqual(overlay)
    expect(validateOverlay({ disabled: [], enabled: [] }, [])).toEqual({
      disabled: [],
      enabled: []
    })
  })

  it.each(['disabled', 'enabled'] as const)('rejects an unknown id in %s', (key) => {
    const overlay = { disabled: [], enabled: [], [key]: ['superpower@claude-plugins-official'] }
    expect(() => validateOverlay(overlay, [plugin])).toThrow(
      'Unknown plugin id: superpower@claude-plugins-official'
    )
  })

  it('rejects an id in both lists', () => {
    expect(() => validateOverlay({ disabled: [plugin], enabled: [plugin] }, [plugin])).toThrow(
      `${plugin} is both enabled and disabled`
    )
  })
})

describe('withPlugin', () => {
  it('turns a plugin on or off in a space, moving it between the lists', () => {
    const overlay = { disabled: [plugin], enabled: ['other'] }
    expect(withPlugin(overlay, plugin, true)).toEqual({ disabled: [], enabled: ['other', plugin] })
    expect(withPlugin(overlay, 'other', false)).toEqual({
      disabled: [plugin, 'other'],
      enabled: []
    })
    expect(withPlugin(overlay, plugin, false)).toEqual(overlay)
  })
})
