import { parse } from 'smol-toml'
import { describe, expect, it } from 'vitest'
import { sandboxDenyPaths, withSandboxProfile } from '../../src/main/grok/sandbox-profile'
import { t } from '../../src/renderer/src/strings/t'

const DENY = ['/Users/Test User/molylab/accounts/claude/other', '/Users/Test User/.codex/auth.json']

describe('withSandboxProfile', () => {
  it('writes a profile that extends devbox and denies exactly the given paths', () => {
    const text = withSandboxProfile('', 'moly-p1', DENY)

    expect(parse(text ?? '')).toEqual({
      profiles: { 'moly-p1': { extends: 'devbox', deny: DENY } }
    })
  })

  it("keeps the user's own profiles, other projects' profiles and other settings", () => {
    const existing = [
      'note = "mine"',
      '[profiles.devwork]',
      'extends = "workspace"',
      'deny = ["~/.ssh"]',
      '[profiles.moly-p2]',
      'extends = "devbox"',
      'deny = ["/elsewhere"]'
    ].join('\n')

    const text = withSandboxProfile(existing, 'moly-p1', DENY)

    expect(parse(text ?? '')).toEqual({
      note: 'mine',
      profiles: {
        devwork: { extends: 'workspace', deny: ['~/.ssh'] },
        'moly-p2': { extends: 'devbox', deny: ['/elsewhere'] },
        'moly-p1': { extends: 'devbox', deny: DENY }
      }
    })
  })

  it('replaces a stale or edited profile of the same name and leaves an up-to-date file alone', () => {
    const widened = '[profiles.moly-p1]\nextends = "devbox"\ndeny = []\n'

    const text = withSandboxProfile(widened, 'moly-p1', DENY) ?? ''

    expect(parse(text)).toEqual({ profiles: { 'moly-p1': { extends: 'devbox', deny: DENY } } })
    expect(withSandboxProfile(text, 'moly-p1', DENY)).toBeNull()
  })

  it('throws on a file that is not TOML or whose profiles are not a table, rather than overwrite it', () => {
    expect(() => withSandboxProfile('[profiles', 'moly-p1', DENY)).toThrow()
    expect(() => withSandboxProfile('profiles = 3', 'moly-p1', DENY)).toThrow(
      t('errors.grok.sandboxProfilesNotTable')
    )
  })
})

describe('sandboxDenyPaths', () => {
  it('takes folders and files, leaves out commands, which are not paths, and adds the keychains', () => {
    expect(
      sandboxDenyPaths(
        [
          { kind: 'folder', path: '/other' },
          { kind: 'command', pattern: '*other*' },
          { kind: 'file', path: '/home/.grok/auth.json' }
        ],
        '/home'
      )
    ).toEqual(['/other', '/home/.grok/auth.json', '/home/Library/Keychains'])
  })
})
