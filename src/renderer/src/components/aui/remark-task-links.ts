import type { Root, RootContent } from 'mdast'
import { taskSpans, type LinkableTask } from '../../orchestrator-links'

// Not a browser address: the chat's link component opens the task it names.
export const TASK_URL = 'moly-task:'

export function remarkTaskLinks(tasks: readonly LinkableTask[]): (tree: Root) => void {
  const visit = (node: Root | RootContent): void => {
    if (!('children' in node) || node.type === 'link' || node.type === 'linkReference') return
    node.children = node.children.flatMap((child): RootContent[] => {
      if (child.type !== 'text') {
        visit(child)
        return [child]
      }
      return taskSpans(child.value, tasks).map((span) =>
        typeof span === 'string'
          ? { type: 'text', value: span }
          : {
              type: 'link',
              url: `${TASK_URL}${span.taskId}`,
              children: [{ type: 'text', value: span.title }]
            }
      )
    }) as typeof node.children
  }
  return visit
}
