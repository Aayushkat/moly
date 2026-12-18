import { expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  JiraBusy,
  JiraForbidden,
  JiraKeyRejected,
  JiraNotFound,
  JiraRefused,
  JiraUnavailable,
  jiraClient,
  jiraSite
} from '../../src/main/jira/api'

const SITE = 'https://moly-test.atlassian.net'
const EMAIL = 'person@example.com'
const TOKEN = 'test-jira-secret'
const BASIC = Buffer.from(`${EMAIL}:${TOKEN}`).toString('base64')
const schema = z.object({ ok: z.boolean() })

function reply(body: unknown, status = 200): typeof fetch {
  return vi.fn<typeof fetch>().mockResolvedValue(
    new Response(status === 204 ? null : typeof body === 'string' ? body : JSON.stringify(body), {
      status
    })
  )
}

const call = (fetchImpl: typeof fetch): Promise<{ ok: boolean }> =>
  jiraClient(SITE, EMAIL, TOKEN, { fetchImpl })('GET', '/myself', undefined, schema)

it('normalizes only Jira Cloud HTTPS origins', () => {
  expect(jiraSite('https://TEAM.atlassian.net/')).toBe('https://team.atlassian.net')
  expect(jiraSite(`${SITE}:443`)).toBe(SITE)
})

it.each([
  'http://team.atlassian.net',
  'https://atlassian.net',
  'https://team.atlassian.net.evil.test',
  'https://evil-atlassian.net',
  'https://jira.example.com',
  `${SITE}:8443`,
  `${SITE}/jira`,
  `${SITE}/..`,
  `${SITE}?x=1`,
  `${SITE}#`,
  `https://person:secret@moly-test.atlassian.net`,
  'https://team.atlassian.net\\@evil.test',
  'https://-team.atlassian.net',
  `${SITE}\n`,
  'not a url'
])('refuses unsafe site %s before fetching', (site) => {
  const fetchImpl = reply({ ok: true })
  expect(jiraSite(site)).toBeNull()
  expect(() => jiraClient(site, EMAIL, TOKEN, { fetchImpl })).toThrow(JiraRefused)
  expect(fetchImpl).not.toHaveBeenCalled()
})

it('uses Basic auth, REST v2, redirect error and the supplied signal; leaves wiki strings intact', async () => {
  const wiki = 'h2. Title\n*bold* [link|https://example.com]'
  const fetchImpl = reply({ description: wiki, comments: [{ body: wiki }] }, 201)
  const signal = new AbortController().signal
  const body = { fields: { description: wiki } }
  const resultSchema = z.object({
    description: z.string(),
    comments: z.array(z.object({ body: z.string() }))
  })
  const result = await jiraClient(SITE, EMAIL, TOKEN, { fetchImpl, signal })(
    'POST',
    '/issue/TEST-1/comment',
    body,
    resultSchema
  )
  expect(result).toEqual({ description: wiki, comments: [{ body: wiki }] })
  expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(`${SITE}/rest/api/2/issue/TEST-1/comment`, {
    method: 'POST',
    redirect: 'error',
    signal,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Basic ${BASIC}`
    },
    body: JSON.stringify(body)
  })
})

it('sends query parameters on GET without a body', async () => {
  const fetchImpl = reply({ ok: true })
  await jiraClient(SITE, EMAIL, TOKEN, { fetchImpl })(
    'GET',
    '/search?jql=assignee%3DcurrentUser()',
    undefined,
    schema
  )
  expect(vi.mocked(fetchImpl).mock.calls[0][0]).toBe(
    `${SITE}/rest/api/2/search?jql=assignee%3DcurrentUser()`
  )
  expect(vi.mocked(fetchImpl).mock.calls[0][1]).not.toHaveProperty('body')
})

it.each([
  'https://evil.test/x',
  '//evil.test/x',
  '/../../../x',
  '/%2e%2e/x',
  '/issue#x',
  '/\\evil.test'
])('refuses an unsafe resource path %s before fetching', async (path) => {
  const fetchImpl = reply({ ok: true })
  await expect(
    jiraClient(SITE, EMAIL, TOKEN, { fetchImpl })('GET', path, undefined, schema)
  ).rejects.toBeInstanceOf(JiraRefused)
  expect(fetchImpl).not.toHaveBeenCalled()
})

it.each([
  [401, JiraKeyRejected],
  [403, JiraForbidden],
  [404, JiraNotFound],
  [429, JiraBusy],
  [500, JiraUnavailable],
  [503, JiraUnavailable],
  [302, JiraUnavailable],
  [400, JiraRefused],
  [422, JiraRefused]
])('maps HTTP %s with JSON and non-JSON bodies', async (status, error) => {
  await expect(
    call(reply({ errorMessages: [`echo ${TOKEN} ${BASIC}`] }, status))
  ).rejects.toBeInstanceOf(error)
  await expect(call(reply(`<html>${TOKEN}</html>`, status))).rejects.toBeInstanceOf(error)
})

it('redacts remote errorMessages and field errors, strips controls and caps the message', async () => {
  const fetchImpl = reply(
    {
      errorMessages: [`bad ${TOKEN}\nBasic ${BASIC} ${BASIC}`],
      errors: { summary: 'missing\u0000 title' }
    },
    400
  )
  await expect(call(fetchImpl)).rejects.toThrow('bad [key][key] [key]; summary: missing title')
  await expect(call(reply({ errorMessages: ['a'.repeat(700)] }, 400))).rejects.toThrow(/^a{600}$/)
  await expect(call(reply({ errorMessages: ['refused'], ok: true }))).rejects.toBeInstanceOf(
    JiraRefused
  )
})

it('redacts token echoes in successful nested content and object keys before returning data', async () => {
  const fetchImpl = reply({ [TOKEN]: [`${TOKEN} Basic ${BASIC} ${BASIC}`, { description: TOKEN }] })
  const result = await jiraClient(SITE, EMAIL, TOKEN, { fetchImpl })(
    'GET',
    '/issue/TEST-1',
    undefined,
    z.unknown()
  )
  expect(result).toEqual({ '[key]': ['[key] [key] [key]', { description: '[key]' }] })
})

it('accepts an empty 204 write reply', async () => {
  const fetchImpl = reply(null, 204)
  await expect(
    jiraClient(SITE, EMAIL, TOKEN, { fetchImpl })(
      'PUT',
      '/issue/TEST-1',
      { fields: { summary: 'x' } },
      z.undefined()
    )
  ).resolves.toBeUndefined()
})

it.each([
  reply('not JSON'),
  reply({ ok: 'yes' }),
  vi.fn<typeof fetch>().mockRejectedValue(new Error(`redirect ${TOKEN} ${BASIC}`)),
  vi.fn<typeof fetch>().mockRejectedValue(new DOMException(TOKEN, 'AbortError')),
  vi
    .fn<typeof fetch>()
    .mockResolvedValue({ text: () => Promise.reject(new Error(TOKEN)) } as Response)
])('discards untrusted transport, body and schema errors', async (fetchImpl) => {
  await expect(call(fetchImpl)).rejects.toBeInstanceOf(JiraUnavailable)
  try {
    await call(fetchImpl)
  } catch (error) {
    expect(error).not.toHaveProperty('cause')
    expect(String(error)).not.toContain(TOKEN)
    expect(String(error)).not.toContain(BASIC)
  }
})
