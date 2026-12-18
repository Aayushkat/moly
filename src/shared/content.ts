import type { ContentBlock } from '@agentclientprotocol/sdk'

export function textOf(blocks: ContentBlock[]): string {
  return blocks.map((block) => (block.type === 'text' ? block.text : '')).join('')
}
