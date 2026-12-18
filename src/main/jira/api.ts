import { z } from 'zod'
import { tEnglish } from '../../renderer/src/strings/english'

export class JiraKeyRejected extends Error {
  constructor() {
    super(tEnglish('jira.api.keyRejected'))
  }
}
export class JiraForbidden extends Error {
  constructor(message = tEnglish('jira.api.forbidden')) {
    super(message)
  }
}
export class JiraNotFound extends Error {
  constructor() {
    super(tEnglish('jira.api.notFound'))
  }
}
export class JiraBusy extends Error {
  constructor() {
    super(tEnglish('jira.api.busy'))
  }
}
export class JiraRefused extends Error {
  constructor(message = tEnglish('jira.api.refused')) {
    super(message)
  }
}
// Jira answered and said what it refused, so the credential got through.
export class JiraReplyRefused extends JiraRefused {}
export class JiraUnavailable extends Error {
  constructor() {
    super(tEnglish('jira.api.unavailable'))
  }
}
export class JiraWriteUnknown extends Error {}

export function jiraSite(input: string): string | null {
  if (
    input !== input.trim() ||
    !/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+atlassian\.net(?::443)?\/?$/i.test(
      input
    )
  )
    return null
  return new URL(input).origin
}

export type JiraClient = <T>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  body: unknown,
  schema: z.ZodType<T>
) => Promise<T>

const errorReply = z.object({
  errorMessages: z.array(z.string()).optional(),
  errors: z.record(z.string(), z.string()).optional()
})

export function jiraClient(
  site: string,
  email: string,
  token: string,
  o: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {}
): JiraClient {
  const origin = jiraSite(site)
  if (!origin) throw new JiraRefused(tEnglish('jira.api.badSite'))
  const basic = Buffer.from(`${email}:${token}`).toString('base64')
  const secrets = [`Basic ${basic}`, basic, token].filter(Boolean)
  const redact = (text: string): string =>
    secrets.reduce((safe, secret) => safe.replaceAll(secret, '[key]'), text)
  const clean = (text: string): string => redact(text.replace(/\p{Cc}/gu, '')).slice(0, 600)
  const sanitize = (value: unknown): unknown => {
    if (typeof value === 'string') return redact(value)
    if (Array.isArray(value)) return value.map(sanitize)
    if (value && typeof value === 'object')
      return Object.fromEntries(
        Object.entries(value).map(([key, entry]) => [redact(key), sanitize(entry)])
      )
    return value
  }

  return async (method, path, body, schema) => {
    let url: URL
    try {
      if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) throw new Error()
      url = new URL(`${origin}/rest/api/2${path}`)
      if (url.origin !== origin || !url.pathname.startsWith('/rest/api/2/') || url.hash)
        throw new Error()
    } catch {
      throw new JiraRefused(tEnglish('jira.api.badPath'))
    }
    let response: Response
    let text: string
    try {
      response = await (o.fetchImpl ?? fetch)(url.href, {
        method,
        redirect: 'error',
        signal: o.signal,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Basic ${basic}`
        },
        ...(body !== undefined && { body: JSON.stringify(body) })
      })
      text = await response.text()
    } catch {
      throw new JiraUnavailable()
    }
    if (response.status === 401) throw new JiraKeyRejected()
    if (response.status === 403) throw new JiraForbidden()
    if (response.status === 404) throw new JiraNotFound()
    if (response.status === 429) throw new JiraBusy()
    if (response.status >= 500 || (response.status >= 300 && response.status < 400))
      throw new JiraUnavailable()

    let data: unknown
    try {
      data = response.status === 204 || text === '' ? undefined : sanitize(JSON.parse(text))
    } catch {
      if (!response.ok) throw new JiraRefused()
      throw new JiraUnavailable()
    }
    const errors = errorReply.safeParse(data)
    const message = errors.success
      ? [
          ...(errors.data.errorMessages ?? []),
          ...Object.entries(errors.data.errors ?? {}).map(([field, text]) => `${field}: ${text}`)
        ].join('; ')
      : ''
    const said = clean(message)
    if (said) throw new JiraReplyRefused(said)
    if (!response.ok) throw new JiraRefused()
    const parsed = schema.safeParse(data)
    if (!parsed.success) throw new JiraUnavailable()
    return parsed.data
  }
}
