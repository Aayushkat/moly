// Typed keys are upper case, as trackers write them, so "gpt-4" or "utf-8" stay words.
const KEY = /^[A-Z][A-Z0-9]{1,9}-\d+$/
const LINEAR_URL =
  /^https?:\/\/linear\.app\/[^/\s]+\/issue\/([A-Za-z][A-Za-z0-9]*-\d+)(?:[/?#]\S*)?$/

// The ticket key when a draft is one Linear ticket or epic link or key and nothing else: it becomes a
// goal as that ticket.
export function pastedTicket(draft: string): string | null {
  const text = draft.trim()
  if (KEY.test(text)) return text
  return text.match(LINEAR_URL)?.[1].toUpperCase() ?? null
}

export interface LinkableTask {
  id: string
  title: string
}

export type TextSpan = string | { taskId: string; title: string }

const WORD = /[\p{L}\p{N}]/u

function standsAlone(text: string, start: number, end: number): boolean {
  return !WORD.test(text.charAt(start - 1)) && !WORD.test(text.charAt(end))
}

// The text split around every task title in it, as whole words. Where titles overlap the longer one
// wins; two tasks with one title link the first.
export function taskSpans(text: string, tasks: readonly LinkableTask[]): TextSpan[] {
  const titled = tasks
    .filter(({ title }) => title.trim() !== '')
    .toSorted((a, b) => b.title.length - a.title.length)
  const spans: TextSpan[] = []
  let at = 0
  for (;;) {
    let found: { start: number; task: LinkableTask } | null = null
    for (const task of titled) {
      let start = text.indexOf(task.title, at)
      while (start !== -1 && !standsAlone(text, start, start + task.title.length))
        start = text.indexOf(task.title, start + 1)
      if (start !== -1 && (found === null || start < found.start)) found = { start, task }
    }
    if (!found) break
    if (found.start > at) spans.push(text.slice(at, found.start))
    spans.push({ taskId: found.task.id, title: found.task.title })
    at = found.start + found.task.title.length
  }
  if (at < text.length) spans.push(text.slice(at))
  return spans
}
