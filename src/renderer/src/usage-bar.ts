export function usageWidth(percent: number): number {
  return Math.max(0, Math.min(100, percent))
}

export function usageTone(percent: number): string {
  return percent >= 100 ? 'full' : percent >= 80 ? 'warn' : ''
}

const SEGMENTS = 7
const SEGMENT_SPAN = 10
const SEGMENT_GAP = 2.2
const SEGMENT_FILL = SEGMENT_SPAN - SEGMENT_GAP
export const SEGMENT_DASH = `${SEGMENT_FILL} ${SEGMENT_GAP}`
export const SEGMENT_PATH_LENGTH = SEGMENTS * SEGMENT_SPAN

export function weekDash(percent: number): string {
  const lengths: number[] = []
  let left = Math.round((usageWidth(percent) / 100) * SEGMENT_PATH_LENGTH)
  for (let index = 0; index < SEGMENTS && left > 0; index++, left -= SEGMENT_SPAN)
    lengths.push(Math.min(SEGMENT_FILL, left))
  return [
    ...lengths.flatMap((length) => [length, SEGMENT_SPAN - length]),
    0,
    SEGMENT_PATH_LENGTH
  ].join(' ')
}
