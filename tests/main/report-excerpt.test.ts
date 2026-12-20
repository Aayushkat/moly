import { describe, expect, it } from 'vitest'
import { excerptReport } from '../../src/main/comms/report-excerpt'

const SEGMENTER = new Intl.Segmenter('en', { granularity: 'grapheme' })

function parts(excerpt: string): { kept: string; omitted: number } {
  const at = excerpt.indexOf('\n\n[')
  const match = /^\n\n\[(\d+) characters left out\./u.exec(excerpt.slice(at))
  if (at < 0 || !match) throw new Error('no marker')
  return { kept: excerpt.slice(0, at), omitted: Number(match[1]) }
}

describe('excerptReport', () => {
  it('returns a report that fits unchanged', () => {
    const text = 'a'.repeat(12_000)
    expect(excerptReport(text, 'helper-1', 12_000)).toBe(text)
  })

  it('keeps the start, counts what was left out and names where to read it', () => {
    const text = 'a'.repeat(12_500)
    const excerpt = excerptReport(text, 'helper-1', 12_000)
    const { kept, omitted } = parts(excerpt)
    expect(excerpt.length).toBeLessThanOrEqual(12_000)
    expect(text.startsWith(kept)).toBe(true)
    expect(kept.length + omitted).toBe(text.length)
    expect(excerpt).toContain('read_session for helper-1')
  })

  it('stays within the limit when the count loses a digit', () => {
    for (const over of [1, 2, 9, 10, 99, 100, 101, 999, 1000, 9999]) {
      const excerpt = excerptReport('a'.repeat(12_000 + over), 'helper-1', 12_000)
      expect(excerpt.length).toBeLessThanOrEqual(12_000)
      expect(parts(excerpt).kept.length + parts(excerpt).omitted).toBe(12_000 + over)
    }
  })

  it.each(['😀', '👨‍👩‍👧‍👦', '🇺🇦', '👍🏽'])('never cuts through %s', (emoji) => {
    for (let pad = 0; pad < 200; pad++) {
      const text = 'x'.repeat(pad) + emoji.repeat(400)
      const excerpt = excerptReport(text, 'helper-1', 400)
      const { kept, omitted } = parts(excerpt)
      const starts = new Set([...SEGMENTER.segment(text)].map(({ index }) => index))
      expect(excerpt.length).toBeLessThanOrEqual(400)
      expect(kept.length + omitted).toBe(text.length)
      expect(starts.has(kept.length)).toBe(true)
    }
  })
})
