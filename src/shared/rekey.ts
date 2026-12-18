export function rekey<T>(map: Map<string, T>, from: string, to: string): T | undefined {
  const value = map.get(from)
  if (value === undefined || from === to) return value
  map.delete(from)
  map.set(to, value)
  return value
}
