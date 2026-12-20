import { plainText, stripFences } from '../../shared/latest-sentence'

const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' })
const HEADING = /^(?:#{1,6}\s+(.+?)|\*\*([^*]+)\*\*)$/u

// Streaming: a fence or bold still being written is left out, so the line never flashes raw marks.
export function thoughtHeadline(thought: string): string | undefined {
  const outside = stripFences(thought)
  const heading = outside
    .split('\n')
    .map((line) => line.trim().match(HEADING))
    .findLast(Boolean)
  const closed = plainText(heading ? (heading[1] ?? heading[2]) : outside).replace(
    /\*\*[^*]*$/u,
    ''
  )
  const text = heading
    ? closed
    : ([...segmenter.segment(closed)].findLast(({ segment }) => segment.trim())?.segment ?? '')
  return text.trim().replace(/\s+/g, ' ') || undefined
}
