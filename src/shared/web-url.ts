export function isWebUrl(url: string): boolean {
  const protocol = URL.parse(url)?.protocol
  return protocol === 'http:' || protocol === 'https:'
}

export function isFileUrl(url: string): boolean {
  return /^file:\/\/\//i.test(url) && URL.canParse(url) && !/%00/i.test(url)
}

export function isBrowserUrl(url: string): boolean {
  return isWebUrl(url) || isFileUrl(url)
}
