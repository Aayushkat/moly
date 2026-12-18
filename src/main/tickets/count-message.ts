import { plural, t } from '../../renderer/src/strings/t'

// A source lists one page of `listed` tickets, so a full page may hold more.
export function ticketCountMessage(
  source: 'linear' | 'jira',
  count: number,
  listed: number
): string {
  if (count === 0) return t(`${source}.source.countNone`)
  if (count === listed) return t(`${source}.source.countMax`)
  return plural(`${source}.source.count`, count)
}
