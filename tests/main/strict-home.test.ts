import { execFile } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ensureStrictHome, validateStrictLink } from '../../src/main/strict/strict-home'
import { strictAmbientEnv, strictDenyRules } from '../../src/main/strict/strict-env'
import { probeStrictHome } from '../../src/main/strict/strict-probe'
import { t } from '../../src/renderer/src/strings/t'
import { SHELL_TEST_TIMEOUT_MS } from '../fixtures/timeouts.mts'
import { onMac } from '../fixtures/platform'

const run = promisify(execFile)

let root: string
let real: string
let molyHome: string
let home: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'moly-strict-')))
  real = join(root, 'real')
  molyHome = join(root, 'molylab')
  home = join(molyHome, 'homes', 's1')
  mkdirSync(real)
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

function put(rel: string, content = '', mode = 0o644): void {
  mkdirSync(dirname(join(real, rel)), { recursive: true })
  writeFileSync(join(real, rel), content, { mode })
}

// Strict mode is macOS-only, so the cases that build a strict home run there alone.
const ensure = (
  links: string[],
  loginPath = '/usr/bin:/bin'
): ReturnType<typeof ensureStrictHome> =>
  ensureStrictHome({
    home,
    realHome: real,
    links,
    forbiddenRoots: [molyHome],
    loginPath,
    shimsDir: join(molyHome, 'shims')
  })

describe.runIf(onMac)('ensureStrictHome', () => {
  it('links existing entries, skips missing ones', async () => {
    put('.nvm/nvm.sh')
    const result = await ensure(['.nvm', '.pyenv'])
    expect(readlinkSync(join(home, '.nvm'))).toBe(join(real, '.nvm'))
    expect(result).toEqual({ linked: ['.nvm'], skipped: [{ rel: '.pyenv', reason: 'missing' }] })
    for (const file of ['.zshenv', '.zprofile', '.bash_profile', '.bashrc', '.profile']) {
      expect(readFileSync(join(home, file), 'utf8')).toBe('. "$HOME/.molylab/tool-init.sh"\n')
    }
    expect(readFileSync(join(home, '.molylab', 'tool-init.sh'), 'utf8')).toContain(
      'export NVM_DIR="$HOME/.nvm"'
    )
  })

  it('secret entries are never linked', async () => {
    put('.ssh/id_x', 'key')
    put('.ssh/known_hosts', 'host key')
    symlinkSync(join(real, '.ssh'), join(real, '.keys'))
    const result = await ensure(['.ssh', '.SSH', '.keys'])
    expect(result.skipped).toEqual([
      { rel: '.ssh', reason: 'never-shared' },
      { rel: '.SSH', reason: 'never-shared' },
      { rel: '.keys', reason: 'never-shared' }
    ])
    expect(readdirSync(join(home, '.ssh'))).toEqual(['known_hosts'])
    expect(lstatSync(join(home, '.ssh', 'known_hosts')).isFile()).toBe(true)
    expect(existsSync(join(home, '.keys'))).toBe(false)
  })

  it('a dir with a secret child is materialized without it', async () => {
    put('.cargo/bin/cargo', '', 0o755)
    put('.cargo/credentials.toml', 'secret')
    put('.docker/config.json', '{}')
    put('.docker/contexts/meta.json', '{}')
    const result = await ensure(['.cargo', '.docker'])
    expect(result.linked).toEqual(['.cargo', '.docker'])
    expect(lstatSync(join(home, '.cargo')).isDirectory()).toBe(true)
    expect(readlinkSync(join(home, '.cargo', 'bin'))).toBe(join(real, '.cargo', 'bin'))
    expect(readlinkSync(join(home, '.docker', 'contexts'))).toBe(join(real, '.docker', 'contexts'))
    expect(existsSync(join(home, '.cargo', 'credentials.toml'))).toBe(false)
    expect(existsSync(join(home, '.docker', 'config.json'))).toBe(false)
  })

  it('a link to a folder holding a secret is materialized without it', async () => {
    put('.config/gh/hosts.yml', 'token')
    put('.config/mise/config.toml')
    symlinkSync(join(real, '.config'), join(real, '.dots'))
    const result = await ensure(['.dots'])
    expect(result.linked).toEqual(['.dots'])
    expect(lstatSync(join(home, '.dots')).isDirectory()).toBe(true)
    expect(readdirSync(join(home, '.dots'))).toEqual(['mise'])
  })

  it.each([
    { folder: '.nvm', alias: '.nvm/sshlink', secret: '.ssh', file: '.ssh/id_x' },
    {
      folder: '.cargo',
      alias: '.cargo/bin/credentials-alias',
      secret: '.cargo/credentials.toml',
      file: '.cargo/credentials.toml'
    }
  ])(
    'skips an inner link to $secret and keeps the other tool entries',
    async ({ folder, alias, secret, file }) => {
      put(`${folder}/bin/tool`, 'tool', 0o755)
      await ensure([folder])
      put(file, 'secret')
      symlinkSync(join(real, secret), join(real, alias))
      symlinkSync('tool', join(real, folder, 'bin', 'tool-alias'))
      put(`${folder}/cache/data`)
      symlinkSync('.', join(real, folder, 'cache', 'loop'))

      for (let pass = 0; pass < 2; pass++) {
        const result = await ensure([folder])
        expect(existsSync(join(home, alias))).toBe(false)
        expect(result.skipped).toContainEqual({ rel: alias, reason: 'never-shared' })
        expect(result.linked).toEqual([folder])
        expect(lstatSync(join(home, folder)).isDirectory()).toBe(true)
        expect(readFileSync(join(home, folder, 'bin', 'tool'), 'utf8')).toBe('tool')
        expect(readFileSync(join(home, folder, 'bin', 'tool-alias'), 'utf8')).toBe('tool')
        expect(realpathSync(join(home, folder, 'cache', 'loop'))).toBe(join(real, folder, 'cache'))
        expect(readlinkSync(join(real, alias))).toBe(join(real, secret))
        expect(readFileSync(join(real, file), 'utf8')).toBe('secret')
      }
    }
  )

  it.each([
    { name: 'a folder holding a secret', target: () => join(real, '.config'), hidden: 'cfg/gh' },
    { name: 'the home itself', target: () => real, hidden: 'cfg/.ssh' },
    { name: 'a secret that does not exist yet', target: () => join(real, '.ssh'), hidden: 'cfg' }
  ])('an inner link to $name never reaches a secret', async ({ target, hidden }) => {
    put('.config/gh/hosts.yml', 'token')
    put('.config/mise/config.toml')
    put('.ssh/id_x', 'secret')
    put('.nvm/bin/tool', 'tool', 0o755)
    symlinkSync(target(), join(real, '.nvm', 'cfg'))
    const result = await ensure(['.nvm'])
    expect(result.linked).toEqual(['.nvm'])
    expect(lstatSync(join(home, '.nvm')).isDirectory()).toBe(true)
    expect(existsSync(join(home, '.nvm', hidden))).toBe(false)
    expect(readFileSync(join(home, '.nvm', 'bin', 'tool'), 'utf8')).toBe('tool')
  })

  it.each([
    { name: 'a link to itself', links: { loop: 'loop' } },
    { name: 'two links to each other', links: { one: 'two', two: 'one' } }
  ])('links a tool folder that holds $name', async ({ links }) => {
    put('.nvm/bin/tool', 'tool', 0o755)
    for (const [name, target] of Object.entries(links)) {
      symlinkSync(target, join(real, '.nvm', name))
    }
    const result = await ensure(['.nvm'])
    expect(result.linked).toEqual(['.nvm'])
    expect(readlinkSync(join(home, '.nvm'))).toBe(join(real, '.nvm'))
  })

  it('fails with a clear message when a tool folder cannot be read', async () => {
    put('.nvm/locked/file')
    chmodSync(join(real, '.nvm', 'locked'), 0o000)
    try {
      await expect(ensure(['.nvm'])).rejects.toThrow(
        t('strict.folderUnreadable', { path: join(real, '.nvm') })
      )
    } finally {
      chmodSync(join(real, '.nvm', 'locked'), 0o700)
    }
  })

  it('a re-run drops delisted links and keeps agent-created files', async () => {
    put('.nvm/nvm.sh')
    put('.bun/bin/bun', '', 0o755)
    put('.local/bin/uv', '', 0o755)
    await ensure(['.nvm', '.bun', '.local/bin'])
    writeFileSync(join(home, 'notes.txt'), 'agent')
    mkdirSync(join(home, '.local', 'share'))
    await ensure(['.nvm'])
    expect(readlinkSync(join(home, '.nvm'))).toBe(join(real, '.nvm'))
    expect(existsSync(join(home, '.bun'))).toBe(false)
    expect(existsSync(join(home, '.local', 'bin'))).toBe(false)
    expect(readFileSync(join(home, 'notes.txt'), 'utf8')).toBe('agent')
    expect(existsSync(join(home, '.local', 'share'))).toBe(true)
    expect(readFileSync(join(home, '.molylab', 'tool-init.sh'), 'utf8')).not.toContain('BUN')
  })

  it('a folder listed with its parent is linked once, never through the parent link', async () => {
    put('.local/bin/uv', '', 0o755)
    const result = await ensure(['.local', '.local/bin'])
    expect(result.linked).toEqual(['.local', '.local/bin'])
    expect(readlinkSync(join(home, '.local'))).toBe(join(real, '.local'))
    expect(readdirSync(join(real, '.local'))).toEqual(['bin'])
    expect(existsSync(join(home, '.molylab-preserved'))).toBe(false)
  })

  it('a folder whose realpath leads into ~/molylab is skipped as loop', async () => {
    mkdirSync(molyHome)
    symlinkSync(molyHome, join(real, '.tools'))
    const result = await ensure(['.tools'])
    expect(result.skipped).toEqual([{ rel: '.tools', reason: 'loop' }])
    expect(existsSync(join(home, '.tools'))).toBe(false)
  })

  it('RF2: the agent shell sees no rc secrets and still finds an nvm tool', async () => {
    put('.zshrc', 'export LEAK_TOKEN=leak\n')
    put('.ssh/id_x', 'key')
    put('.nvm/versions/node/v22/bin/moly-node-stub', '#!/bin/sh\necho v22-stub\n', 0o755)
    put('.pyenv/shims/python3', '#!/bin/sh\n', 0o755)
    const loginPath = `${real}/.nvm/versions/node/v22/bin:${real}/.pyenv/shims:/usr/bin:/bin`
    await ensure(['.nvm', '.pyenv', '.ssh'], loginPath)
    const { stdout } = await run(
      '/bin/zsh',
      [
        '-ilc',
        'echo ${LEAK_TOKEN:-none}; echo ${NPM_TOKEN:-none}; command -v moly-node-stub; moly-node-stub; ls ~/.ssh/id_x 2>&1; command -v python3'
      ],
      {
        env: strictAmbientEnv({ PATH: loginPath, NPM_TOKEN: 'ambient', LANG: 'C' }, home, real),
        timeout: SHELL_TEST_TIMEOUT_MS
      }
    )
    const [leak, npm, stubPath, version, keys, python] = stdout.trim().split('\n').slice(-6)
    expect([leak, npm, version]).toEqual(['none', 'none', 'v22-stub'])
    expect(stubPath.startsWith(`${home}/.nvm/`)).toBe(true)
    expect(keys).toContain('No such file or directory')
    // /usr/bin/python3 exists on macOS, so the shim wins only if tool-init runs after path_helper.
    expect(python).toBe(`${home}/.pyenv/shims/python3`)
  })

  it(
    "the account guard shims stay ahead of a shared folder's claude after the shell starts",
    async () => {
      put('.local/bin/claude', '#!/bin/sh\n', 0o755)
      const shims = join(molyHome, 'shims')
      mkdirSync(shims, { recursive: true })
      writeFileSync(join(shims, 'claude'), '#!/bin/sh\n', { mode: 0o755 })
      const loginPath = `${real}/.local/bin:/usr/bin:/bin`
      await ensure(['.local/bin'], loginPath)
      const { stdout } = await run('/bin/zsh', ['-ilc', 'command -v claude'], {
        env: strictAmbientEnv({ PATH: `${shims}:${loginPath}`, LANG: 'C' }, home, real),
        timeout: SHELL_TEST_TIMEOUT_MS
      })
      expect(stdout.trim().split('\n').at(-1)).toBe(join(shims, 'claude'))
    },
    SHELL_TEST_TIMEOUT_MS
  )
})

describe('validateStrictLink', () => {
  it.each(['', '.', '..', '../x', '/abs', 'a/../b', 'a//b', 'molylab', '.molylab', 'Library'])(
    'refuses %j',
    (rel) => {
      expect(validateStrictLink(rel)).toEqual(expect.any(String))
    }
  )

  it('names shell startup files and accepts tool folders', () => {
    expect(validateStrictLink('.zshrc')).toBe(t('strict.linkStartupFile'))
    expect(validateStrictLink('.oh-my-zsh')).toBe(t('strict.linkStartupFile'))
    expect(validateStrictLink('.nvm')).toBeNull()
    expect(validateStrictLink('.config/mise')).toBeNull()
    expect(validateStrictLink('Library/Keychains')).toBeNull()
  })
})

describe.runIf(onMac)('strictAmbientEnv', () => {
  it('keeps only the passthrough list, sets HOME and drops PATH entries under the real home', () => {
    const env = strictAmbientEnv(
      {
        NPM_TOKEN: 'ambient',
        SSH_AUTH_SOCK: '/agent.sock',
        XDG_CONFIG_HOME: '/r/.config',
        LANG: 'C',
        HOME: '/r',
        PATH: '/r/.nvm/x/bin:/usr/bin'
      },
      '/h',
      '/r'
    )
    expect(env).toEqual({ LANG: 'C', HOME: '/h', PATH: '/usr/bin' })
  })
})

describe('strictDenyRules', () => {
  it('denies security and the never-shared paths by absolute path', () => {
    const rules = strictDenyRules('/tmp/h')
    expect(rules).toContain('Bash(security *)')
    expect(rules).toContain('Read(//tmp/h/.ssh/**)')
    expect(rules).toContain('Edit(//tmp/h/.netrc)')
  })
})

describe.runIf(onMac)('probeStrictHome', () => {
  const probe = (
    input: Partial<Parameters<typeof probeStrictHome>[0]>
  ): ReturnType<typeof probeStrictHome> => {
    const normalEnv = { PATH: `${real}/.home-tool/bin:/usr/bin:/bin`, HOME: real }
    return probeStrictHome({
      home,
      realHome: real,
      shell: '/bin/zsh',
      normalEnv,
      strictEnv: strictAmbientEnv(normalEnv, home, real),
      claudeMdFiles: [],
      ...input
    })
  }

  it('RF3: reports a tool found normally but not in the strict home', async () => {
    put('.home-tool/bin/home-only-tool', '#!/bin/sh\n', 0o755)
    await ensure([])
    const result = await probe({ bins: ['home-only-tool', 'sh'] })
    expect(result.missingTools).toEqual([{ bin: 'home-only-tool', hint: '.home-tool' }])
  })

  it('notes a CLAUDE.md @~/ import', async () => {
    put('CLAUDE.md', 'Rules\n@~/.claude/RULES.md\nwrite to me@~/x, not an import\n')
    const result = await probe({ bins: ['sh'], claudeMdFiles: [join(real, 'CLAUDE.md')] })
    expect(result).toEqual({
      missingTools: [],
      notes: [t('strict.homeImport', { file: join(real, 'CLAUDE.md'), path: '~/.claude/RULES.md' })]
    })
  })
})
