export function handoverTitle(text: string): string {
  return (text.split('\n')[0] ?? '').replace(/^\s*#+\s*|\s*#+\s*$/g, '').trim()
}
