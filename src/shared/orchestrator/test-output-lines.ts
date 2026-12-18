// Vitest names a failure in its summary ("FAIL  file > suite > test") and again in its list
// ("× suite > test"); playwright numbers its failures ("1) [project] › file › title").
export const VITEST_FAIL = /^\s*FAIL\s+(\S.*?)\s*$/
export const VITEST_CROSS = /^\s*[×✗]\s+(\S.*?)(?:\s+\d+ms)?$/
export const PLAYWRIGHT_FAIL = /^\s*\d+\)\s+(\S.*?›.*?)(?:\s+─+)?$/

// eslint-disable-next-line no-control-regex -- colour and cursor codes in test output start with ESC
const ESCAPE_CODE = /\u001b\[[0-9;?]*[ -/]*[@-~]/g

// A line of test output without its colour and cursor codes.
export const plainLine = (line: string): string => line.replace(ESCAPE_CODE, '')
