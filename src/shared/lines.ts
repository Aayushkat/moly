// Readers of text another program wrote: a line ends in `\n` or `\r\n`. A lone `\r` is not a
// line end (progress output redraws with it) and stays part of the line.
export function splitLines(text: string): string[] {
  return text.split(/\r?\n/)
}

export function withoutLineEnd(text: string): string {
  return text.replace(/\r?\n$/, '')
}
