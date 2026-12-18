import { createContext } from 'react'
import type { LinkableTask } from './orchestrator-links'

export interface TaskLinks {
  tasks: LinkableTask[]
  open: (taskId: string) => void
}

// Set where a conversation's task titles open their task: the orchestrator's page.
export const TaskLinkContext = createContext<TaskLinks | null>(null)
