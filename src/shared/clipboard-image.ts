export function rememberClipboardImage(keys: readonly string[], key: string): string[] {
  return [...new Set([...keys.filter((held) => held !== key), key])].slice(-50)
}
