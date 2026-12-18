import { z } from 'zod'

export const LINEAR_API = 'https://api.linear.app/graphql'
const MAX_MESSAGE = 300

export class LinearKeyRejected extends Error {}
export class LinearForbidden extends Error {}
export class LinearBusy extends Error {}
export class LinearRefused extends Error {}
export class LinearUnavailable extends Error {}
export class LinearWriteUnknown extends Error {}

export type LinearClient = <T>(
  query: string,
  variables: Record<string, unknown>,
  schema: z.ZodType<T>
) => Promise<T>

export function cleanMessage(raw: string, key: string): string {
  let text = raw.replace(/\p{Cc}/gu, '')
  if (key) text = text.replaceAll(`Bearer ${key}`, '[key]').replaceAll(key, '[key]')
  return text.slice(0, MAX_MESSAGE)
}

function failureOf(code: unknown, message: string, key: string): Error {
  switch (code) {
    case 'AUTHENTICATION_ERROR':
      return new LinearKeyRejected()
    case 'FORBIDDEN':
      return new LinearForbidden(cleanMessage(message, key))
    case 'RATELIMITED':
      return new LinearBusy()
    default:
      return new LinearRefused(cleanMessage(message, key))
  }
}

function failureOfStatus(status: number): Error {
  if (status === 401) return new LinearKeyRejected()
  if (status === 403) return new LinearForbidden()
  if (status === 429) return new LinearBusy()
  return new LinearUnavailable()
}

const errorReply = z.object({
  errors: z
    .tuple([
      z
        .object({
          message: z.string().catch(''),
          extensions: z.object({ code: z.unknown() }).partial().catch({})
        })
        .catch({ message: '', extensions: {} })
    ])
    .rest(z.unknown())
})

export function linearClient(
  key: string,
  o: { endpoint?: string; fetchImpl?: typeof fetch; signal?: AbortSignal } = {}
): LinearClient {
  return async (query, variables, schema) => {
    let response: Response
    let text: string
    try {
      response = await (o.fetchImpl ?? fetch)(o.endpoint ?? LINEAR_API, {
        method: 'POST',
        redirect: 'error',
        signal: o.signal,
        headers: { 'Content-Type': 'application/json', Authorization: key },
        body: JSON.stringify({ query, variables })
      })
      text = await response.text()
    } catch {
      throw new LinearUnavailable()
    }
    let body: unknown
    try {
      body = JSON.parse(text)
    } catch {
      throw failureOfStatus(response.status)
    }
    const failed = errorReply.safeParse(body)
    if (failed.success) {
      const { message, extensions } = failed.data.errors[0]
      throw failureOf(extensions.code, message, key)
    }
    if (!response.ok) throw failureOfStatus(response.status)
    const parsed = z.object({ data: schema }).safeParse(body)
    if (!parsed.success) throw new LinearUnavailable()
    return parsed.data.data
  }
}
