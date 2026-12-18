// Every session lists each skill's name and description; the overhead stands for the markup around them.
export const SKILL_TOKEN_OVERHEAD = 12

export const estimateTokens = (name: string, description: string): number =>
  Math.round((name.length + description.length) / 4) + SKILL_TOKEN_OVERHEAD
