const TEST_FOLDERS = new Set(['tests', 'test', '__tests__', 'e2e', 'spec'])

const TEST_FILE_PATTERNS = [/.\.(?:test|spec)\../, /._test\.go$/, /^test_.+\.py$/]

// Paths are repo-relative with `/` separators, as git lists them. A folder counts only as a whole
// segment, so `contest/` or `testing/` is code.
export function isTestFile(path: string): boolean {
  const parts = path.split('/')
  const name = parts.pop() ?? ''
  return (
    parts.some((folder) => TEST_FOLDERS.has(folder)) ||
    TEST_FILE_PATTERNS.some((re) => re.test(name))
  )
}

export function onlyTests(files: readonly string[]): boolean {
  return files.length > 0 && files.every(isTestFile)
}
