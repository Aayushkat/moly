import { tEnglish } from '../renderer/src/strings/t'

export const TOOL_OUTPUT_LIMIT = 64_000
// English in every language: main and the renderer must cut alike, and output stored under one
// language must still be recognised after a switch.
const TRUNCATION_LINE = `${tEnglish('chat.outputTruncated')}\n`

// Main and the renderer cut the same way, so a delta applied on either side yields the same text.
// The kept text starts on a whole line, unless all of it is one unfinished line.
export function outputTail(output: string): string {
  if (output.length <= TOOL_OUTPUT_LIMIT) return output
  const kept = output.slice(output.length - (TOOL_OUTPUT_LIMIT - TRUNCATION_LINE.length))
  const newline = kept.indexOf('\n')
  return (
    TRUNCATION_LINE + (newline >= 0 && newline < kept.length - 1 ? kept.slice(newline + 1) : kept)
  )
}

export function firstOutputLine(output: string): string {
  const text = output.startsWith(TRUNCATION_LINE) ? output.slice(TRUNCATION_LINE.length) : output
  return text.split('\n', 1)[0]
}
