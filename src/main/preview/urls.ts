import { t } from '../../renderer/src/strings/t'

export const SPACE_PARTITION_PREFIX = 'space-'

/** The folder Electron keeps a space's browser data in, under userData/Partitions. */
export const spacePartitionName = (spaceId: string): string => `${SPACE_PARTITION_PREFIX}${spaceId}`

export function partitionForSpace(spaceId: string): string {
  return `persist:${spacePartitionName(spaceId)}`
}

const PREVIEW_PROTOCOLS = ['http:', 'https:', 'about:']

export function isAllowedPreviewUrl(url: string): boolean {
  const parsed = URL.parse(url)
  return (
    !!parsed && PREVIEW_PROTOCOLS.includes(parsed.protocol) && !parsed.username && !parsed.password
  )
}

const LOCAL_HOST = /^(localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1\])$/
const HOST_PORT = /^[^\s/:?#]+:\d+(?=[/?#]|$)/
const SCHEME = /^[a-z][a-z\d+.-]*:/i

export function normalizeTypedUrl(input: string): string {
  const value = input.trim()
  const needsScheme = HOST_PORT.test(value) || !SCHEME.test(value)
  const url = needsScheme ? `https://${value}` : value
  const parsed = URL.parse(url)
  if (!parsed || !PREVIEW_PROTOCOLS.includes(parsed.protocol) || parsed.username || parsed.password)
    throw new Error(t('preview.invalidUrl'))
  if (needsScheme && LOCAL_HOST.test(parsed.hostname)) return `http://${value}`
  return url
}

export function chromeUserAgent(electronUa: string): string {
  return electronUa.replace(/\s*(?:molylab|electron)\/\S+/gi, '').trim()
}

export function savedPreviewUrl(url: string | null): string | null {
  const parsed = url === null ? null : URL.parse(url)
  if (!parsed || !PREVIEW_PROTOCOLS.includes(parsed.protocol)) return null
  parsed.username = ''
  parsed.password = ''
  parsed.search = ''
  parsed.hash = ''
  return parsed.href
}
