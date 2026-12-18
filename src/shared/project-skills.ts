// Where Claude and Codex read a repository's own skills; Moly writes a new project skill into both.
export const PROJECT_SKILL_FOLDERS = [
  { vendor: 'claude', dir: '.claude/skills' },
  { vendor: 'codex', dir: '.agents/skills' }
] as const

export const SKILL_FILE = 'SKILL.md'
