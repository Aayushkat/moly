export interface DraftRow {
  name: string
  removed: boolean
}

export function startDraft(skills: string[]): DraftRow[] {
  return skills.map((name) => ({ name, removed: false }))
}

export function moveRow(rows: DraftRow[], index: number, offset: -1 | 1): DraftRow[] {
  const target = index + offset
  if (target < 0 || target >= rows.length) return rows
  const next = [...rows]
  next[index] = rows[target]
  next[target] = rows[index]
  return next
}

export function toggleRemoved(rows: DraftRow[], index: number): DraftRow[] {
  return rows.map((row, at) => (at === index ? { ...row, removed: !row.removed } : row))
}

export function addRow(rows: DraftRow[], name: string): DraftRow[] {
  return [...rows, { name, removed: false }]
}

export function draftSkills(rows: DraftRow[]): string[] {
  return rows.filter(({ removed }) => !removed).map(({ name }) => name)
}

export function draftChanged(rows: DraftRow[], skills: string[]): boolean {
  return draftSkills(rows).join('\n') !== skills.join('\n')
}
