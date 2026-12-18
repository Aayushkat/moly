import { expect, it } from 'vitest'
import { AMBIENT_AUTH_KEYS, cleanAmbientEnv, droppedAmbientNames } from '../../src/main/env-hygiene'
import { systemPath } from '../fixtures/platform'

it('cleanAmbientEnv removes CLAUDE_CONFIG_DIR, GH_TOKEN, GITHUB_PERSONAL_ACCESS_TOKEN, GITHUB_PAT, GH_PAT, GITHUB_OAUTH_TOKEN, HOMEBREW_GITHUB_API_TOKEN, GITHUB_API_TOKEN, GIT_AUTHOR_EMAIL, GIT_SSH_COMMAND, GIT_CONFIG_KEY_0, ANTHROPIC_BASE_URL and OPENAI_API_KEY and keeps PATH and HOME', () => {
  const env = cleanAmbientEnv({
    CLAUDE_CONFIG_DIR: '/ambient',
    GH_TOKEN: 'tok-1',
    GITHUB_PERSONAL_ACCESS_TOKEN: 'tok-3',
    GITHUB_PAT: 'tok-4',
    GH_PAT: 'tok-5',
    GITHUB_OAUTH_TOKEN: 'tok-6',
    HOMEBREW_GITHUB_API_TOKEN: 'tok-7',
    GITHUB_API_TOKEN: 'tok-8',
    GIT_AUTHOR_EMAIL: 'ambient@example.test',
    GIT_SSH_COMMAND: 'ssh -i /ambient',
    GIT_CONFIG_KEY_0: 'user.email',
    ANTHROPIC_BASE_URL: 'https://proxy.invalid',
    OPENAI_API_KEY: 'tok-2',
    PATH: systemPath(),
    HOME: '/home/me'
  })

  expect(env).toEqual({ PATH: systemPath(), HOME: '/home/me' })
})

it('cleanAmbientEnv drops every listed key and the prefixed families, and leaves the input untouched', () => {
  const input: NodeJS.ProcessEnv = {
    ...Object.fromEntries(AMBIENT_AUTH_KEYS.map((key) => [key, 'x'])),
    GIT_CONFIG_VALUE_3: 'x',
    MOLY_SECRET_1: 'tok-3',
    CODEX_CONFIG: '{"mcp_servers":{}}',
    ANTHROPIC_AUTH_TOKEN: 'tok-4',
    LANG: 'en_US.UTF-8'
  }

  expect(cleanAmbientEnv(input)).toEqual({ LANG: 'en_US.UTF-8' })
  expect(input['GH_TOKEN']).toBe('x')
})

it('strips every Claude OAuth override and Codex access token', () => {
  expect(
    cleanAmbientEnv({
      PATH: '/bin',
      HOME: '/home',
      CLAUDE_CODE_OAUTH_REFRESH_TOKEN: 'fake',
      CLAUDE_CODE_OAUTH_SCOPES: 'fake',
      CLAUDE_CODE_OAUTH_CLIENT_ID: 'fake',
      CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR: '4',
      CODEX_ACCESS_TOKEN: 'fake'
    })
  ).toEqual({ PATH: '/bin', HOME: '/home' })
})

it('GROK_HOME and XAI_API_KEY are stripped', () => {
  expect(
    cleanAmbientEnv({ PATH: '/bin', GROK_HOME: '/ambient/grok', XAI_API_KEY: 'fake' })
  ).toEqual({ PATH: '/bin' })
})

it('cleanAmbientEnv on Windows drops auth variables in any letter case and keeps one PATH', () => {
  expect(
    cleanAmbientEnv({ Anthropic_Api_Key: 'x', Gh_Token: 'tok', Path: 'C:\\bin' }, 'windows')
  ).toEqual({ PATH: 'C:\\bin' })
})

it('droppedAmbientNames names only the auth variables, as the env spells them', () => {
  const env = { Path: 'C:\\bin', SystemRoot: 'C:\\Windows', Gh_Token: 'tok' }
  expect(droppedAmbientNames(env, 'windows')).toEqual(['Gh_Token'])
  expect(droppedAmbientNames({ PATH: '/usr/bin', GH_TOKEN: 'tok' }, 'mac')).toEqual(['GH_TOKEN'])
})
