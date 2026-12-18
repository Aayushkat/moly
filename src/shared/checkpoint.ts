export type FileState =
  { type: 'file'; mode: number; blob: string } | { type: 'symlink'; target: string }

export interface FileChange {
  path: string
  before: FileState | null
  after: FileState | null
}
