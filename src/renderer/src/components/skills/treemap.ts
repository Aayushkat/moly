interface Block<T> {
  item: T
  x: number
  y: number
  w: number
  h: number
}

interface Area<T> {
  item: T
  area: number
}

const total = (areas: readonly { area: number }[]): number =>
  areas.reduce((sum, { area }) => sum + area, 0)

// The most stretched block a strip along `side` would hold; 1 is a square.
function worstRatio(strip: readonly Area<unknown>[], side: number): number {
  const sum = total(strip)
  return Math.max(
    ...strip.map(({ area }) =>
      Math.max((side * side * area) / (sum * sum), (sum * sum) / (side * side * area))
    )
  )
}

// Squarified treemap: blocks keep their order by value, areas follow the values, and each strip
// grows while that keeps its blocks closer to square.
export function squarify<T>(
  items: readonly { item: T; value: number }[],
  width: number,
  height: number
): Block<T>[] {
  const sized = items.filter(({ value }) => value > 0).sort((a, b) => b.value - a.value)
  const sum = sized.reduce((all, { value }) => all + value, 0)
  let rest: Area<T>[] = sized.map(({ item, value }) => ({
    item,
    area: (value / sum) * width * height
  }))
  let [x, y, w, h] = [0, 0, width, height]
  const blocks: Block<T>[] = []
  while (rest.length > 0) {
    const side = Math.min(w, h)
    let count = 1
    while (
      count < rest.length &&
      worstRatio(rest.slice(0, count + 1), side) <= worstRatio(rest.slice(0, count), side)
    )
      count += 1
    const strip = rest.slice(0, count)
    const thickness = total(strip) / side
    let offset = 0
    for (const { item, area } of strip) {
      const length = area / thickness
      blocks.push(
        w >= h
          ? { item, x, y: y + offset, w: thickness, h: length }
          : { item, x: x + offset, y, w: length, h: thickness }
      )
      offset += length
    }
    if (w >= h) [x, w] = [x + thickness, w - thickness]
    else [y, h] = [y + thickness, h - thickness]
    rest = rest.slice(count)
  }
  return blocks
}
