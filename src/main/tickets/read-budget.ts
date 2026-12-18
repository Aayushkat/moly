import { MAX_TICKET_BODY } from './tickets'

export const COMMENT_BUDGET = 30_000

// Counted in code points, so a page never splits a surrogate pair.
export function textPage(text: string, from: number): { page: string; next: number | null } {
  const points = [...text]
  const end = from + MAX_TICKET_BODY
  return { page: points.slice(from, end).join(''), next: end < points.length ? end : null }
}

// The leading comments that fit in COMMENT_BUDGET; a first comment over it alone is cut to fit.
export function commentsWithinBudget<T extends { body: string }>(
  comments: T[]
): (T & { cut?: true })[] {
  const kept: (T & { cut?: true })[] = []
  let used = 0
  for (const comment of comments) {
    const points = [...comment.body]
    used += points.length
    if (used <= COMMENT_BUDGET) kept.push(comment)
    else {
      if (kept.length === 0)
        kept.push({ ...comment, body: points.slice(0, COMMENT_BUDGET).join(''), cut: true })
      break
    }
  }
  return kept
}
