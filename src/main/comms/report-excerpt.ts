import { tEnglish } from '../../renderer/src/strings/t'

// Characters read past the cut so a cluster that straddles it is seen whole.
const LOOKAHEAD = 64

function marker(omitted: number, sessionId: string): string {
  return tEnglish('comms.reportCut', { count: omitted, id: sessionId })
}

// Segmenting from the start keeps paired characters such as flags aligned.
function graphemeBoundaryAtOrBefore(text: string, cut: number): number {
  let boundary = 0
  for (const { index } of new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(
    text.slice(0, cut + LOOKAHEAD)
  )) {
    if (index > cut) break
    boundary = index
  }
  return boundary
}

// Every length is a JS string length, so kept text plus the omitted count is the original length.
// The marker is sized for the largest count first, so the result never passes max.
export function excerptReport(text: string, sessionId: string, max: number): string {
  if (text.length <= max) return text
  const budget = max - marker(text.length, sessionId).length
  const kept = text.slice(0, graphemeBoundaryAtOrBefore(text, budget))
  return kept + marker(text.length - kept.length, sessionId)
}
