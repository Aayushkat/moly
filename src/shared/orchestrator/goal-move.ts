export const GOAL_MOVES = ['next', 'end'] as const
export type GoalMove = (typeof GOAL_MOVES)[number]
