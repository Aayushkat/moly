import type { Root, RootContent } from 'mdast'

export function remarkFileLinks(): (tree: Root) => void {
  const visit = (node: Root | RootContent): void => {
    if (!('children' in node) || node.type === 'link' || node.type === 'linkReference') return
    node.children = node.children.flatMap((child) => {
      if (child.type !== 'text') {
        visit(child)
        return [child]
      }
      const parts: RootContent[] = []
      let offset = 0
      for (const match of child.value.matchAll(/file:\/\/\/[^\s<>"`]+/gi)) {
        const url = trimUrlPunctuation(match[0])
        const start = match.index
        if (start > offset) parts.push({ type: 'text', value: child.value.slice(offset, start) })
        parts.push({ type: 'link', url, children: [{ type: 'text', value: url }] })
        offset = start + url.length
      }
      if (!offset) return [child]
      if (offset < child.value.length)
        parts.push({ type: 'text', value: child.value.slice(offset) })
      return parts
    }) as typeof node.children
  }
  return visit
}

function trimUrlPunctuation(url: string): string {
  let extraClosing = 0
  for (const char of url) {
    if (char === ')') extraClosing++
    else if (char === '(') extraClosing--
  }
  url = url.replace(/[.,;:!?]+$/, '')
  while (url.endsWith(')') && extraClosing > 0) {
    url = url.slice(0, -1).replace(/[.,;:!?]+$/, '')
    extraClosing--
  }
  return url
}
