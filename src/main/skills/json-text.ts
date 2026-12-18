// Edits one member of an object inside a JSON file's text, so every other byte stays as it was.
// The text has already been parsed as JSON; the scanner only has to find where things are.

interface Member {
  key: string
  start: number
  value: number
  end: number
}

interface Group {
  open: number
  close: number
  members: Member[]
}

export interface RemovedMember {
  // The member's own text, from its key to the end of its value.
  entry: string
  // The group's inside as it was with this member its only one, for a group Delete emptied.
  inner: string
  // Every key the group had before, this one included, to find the member's neighbours again.
  order: string[]
}

const isSpace = (char: string | undefined): boolean =>
  char === ' ' || char === '\t' || char === '\n' || char === '\r'

function skipSpace(text: string, from: number): number {
  let at = from
  while (isSpace(text[at])) at++
  return at
}

function skipString(text: string, from: number): number {
  let at = from + 1
  while (text[at] !== '"') at += text[at] === '\\' ? 2 : 1
  return at + 1
}

function skipValue(text: string, from: number): number {
  const first = text[from]
  if (first === '"') return skipString(text, from)
  if (first !== '{' && first !== '[') {
    let at = from
    while (at < text.length && !isSpace(text[at]) && !',}]'.includes(text[at] ?? '')) at++
    return at
  }
  let depth = 0
  let at = from
  do {
    const char = text[at]
    if (char === '"') at = skipString(text, at)
    else {
      if (char === '{' || char === '[') depth++
      if (char === '}' || char === ']') depth--
      at++
    }
  } while (depth > 0)
  return at
}

function scanObject(text: string, open: number): Group {
  const members: Member[] = []
  let at = skipSpace(text, open + 1)
  while (text[at] !== '}') {
    const keyEnd = skipString(text, at)
    const key = JSON.parse(text.slice(at, keyEnd)) as string
    const valueStart = skipSpace(text, text.indexOf(':', keyEnd) + 1)
    const end = skipValue(text, valueStart)
    members.push({ key, start: at, value: valueStart, end })
    at = skipSpace(text, end)
    if (text[at] === ',') at = skipSpace(text, at + 1)
  }
  return { open, close: at, members }
}

function findGroup(text: string, root: Group, group: string): Group | null {
  const member = root.members.findLast(({ key }) => key === group)
  return member && text[member.value] === '{' ? scanObject(text, member.value) : null
}

const scanRoot = (text: string): Group => scanObject(text, skipSpace(text, 0))

function gapBetween(text: string, { open, members }: Group): string {
  const [first, second] = members
  if (!first) return ','
  return second ? text.slice(first.end, second.start) : `,${text.slice(open + 1, first.start)}`
}

export function removeMember(
  text: string,
  group: string,
  key: string
): [string, RemovedMember] | null {
  const found = findGroup(text, scanRoot(text), group)
  const index = found?.members.findLastIndex((member) => member.key === key) ?? -1
  if (!found || index < 0) return null
  const { members, open, close } = found
  const member = members[index]
  const next = members[index + 1]
  const previous = members[index - 1]
  const last = members[members.length - 1]
  if (!member || !last) return null
  const [from, to] = next
    ? [member.start, next.start]
    : previous
      ? [previous.end, member.end]
      : [open + 1, close]
  const lead = text.slice(open + 1, (members[0] ?? member).start)
  const trail = text.slice(last.end, close)
  const entry = text.slice(member.start, member.end)
  return [
    text.slice(0, from) + text.slice(to),
    { entry, inner: `${lead}${entry}${trail}`, order: members.map((m) => m.key) }
  ]
}

// A file Claude or the user emptied or removed the group from gets the group added as text; a
// group that is no longer an object is left alone.
export function insertMember(
  text: string,
  group: string,
  key: string,
  removed: RemovedMember
): string | null {
  if (text === '') return `{\n  ${JSON.stringify(group)}: { ${removed.entry} }\n}\n`
  const root = scanRoot(text)
  const found = findGroup(text, root, group)
  if (!found) {
    if (root.members.some((member) => member.key === group)) return null
    const added = `${JSON.stringify(group)}: { ${removed.entry} }`
    const last = root.members[root.members.length - 1]
    return last
      ? text.slice(0, last.end) + gapBetween(text, root) + added + text.slice(last.end)
      : text.slice(0, root.open + 1) + added + text.slice(root.close)
  }
  if (found.members.some((member) => member.key === key)) return text
  const { members, open, close } = found
  const { entry, inner, order } = removed
  if (members.length === 0) return text.slice(0, open + 1) + inner + text.slice(close)
  const gap = gapBetween(text, found)
  const position = order.indexOf(key)
  const earlier = new Set(order.slice(0, position))
  const later = new Set(order.slice(position + 1))
  const previous = members.findLast((member) => earlier.has(member.key))
  const successor = members.find((member) => later.has(member.key))
  if (successor && !previous)
    return text.slice(0, successor.start) + entry + gap + text.slice(successor.start)
  const after = previous ?? members[members.length - 1]
  return after ? text.slice(0, after.end) + gap + entry + text.slice(after.end) : null
}
