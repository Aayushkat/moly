export type Readiness =
  | { kind: 'ready' }
  | { kind: 'off'; skills: string[] }
  | { kind: 'missing'; skills: string[] }
  | { kind: 'none' }
