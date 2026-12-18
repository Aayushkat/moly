export const REDACTED = '[redacted]'

// Every repeat that may start at many places in one long run is bounded, so a 2 MiB log of base64 or dotted
// text costs linear time instead of a rescan from each word boundary.
const VENDOR_KEY =
  /\b(?:sk-ant-[\w-]{16,}|sk-(?:proj-)?[\w-]{20,}|xai-[\w-]{16,}|gh[pousr]_\w{16,}|github_pat_\w{16,}|lin_api_\w{16,}|lin_oauth_\w{16,})/g
// Only the header is bounded: a payload or signature scan ends at the next dot, so it never repeats.
const JWT = /\beyJ[\w-]{1,2048}\.[\w-]+\.[\w-]*/g
const AUTH_SCHEME = /\b((?:Bearer|Basic)\s+)(?!\[redacted\])[\w.~+/=-]+/gi
const URL_PASSWORD = /\b([a-z][a-z0-9+.-]{0,31}:\/\/[^\s:@/]{1,256}:)[^\s@/]{1,256}(?=@)/gi
const EMAIL = /\b[\w.+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,8}\.[A-Za-z]{2,24}\b/g
// From the keyword on: what comes before it in the name stays as it is, so it need not be matched.
const SECRET_NAME = String.raw`(?:token|secret|passw(?:or)?d|api[_-]?key|authorization|cookie)[\w.-]{0,64}`
const QUOTED_VALUE = new RegExp(
  String.raw`(${SECRET_NAME}["']?[ \t]{0,16}[=:][ \t]{0,16})(["'])(?!\2)(?:(?:Bearer|Basic)\s+)?(?:\\.|(?!\2)[^\\\n])+\2`,
  'gi'
)
const BARE_VALUE = new RegExp(
  String.raw`(${SECRET_NAME}[ \t]{0,16}[=:][ \t]{0,16}(?:(?:Bearer|Basic)\s+)?)(?!\[redacted\]|(?:Bearer|Basic)\s|["'])[^\s"',;&]+`,
  'gi'
)

// The folders of an absolute path or file URL standing on its own. The last part stays, so the reader
// still sees what was meant; a folder name with spaces keeps its words after the last space.
const PATH_FOLDERS = /(?<=^|[\s'"(=])(?:file:\/\/)?(?:~?\/|[A-Za-z]:[\\/]|\\\\)[^\s'"]*[\\/]/g

/** Drops the folders of each absolute path, which name the person and their machine. */
export function withoutFolders(text: string): string {
  return text.replace(PATH_FOLDERS, '')
}

/** Replaces each secret Moly knows the shape of and every e-mail address, keeping the rest of the line. */
export function redactSecrets(text: string): string {
  return text
    .replace(VENDOR_KEY, REDACTED)
    .replace(JWT, REDACTED)
    .replace(AUTH_SCHEME, `$1${REDACTED}`)
    .replace(URL_PASSWORD, `$1${REDACTED}`)
    .replace(EMAIL, REDACTED)
    .replace(QUOTED_VALUE, (match: string, head: string, quote: string) =>
      match.endsWith(`${REDACTED}${quote}`) ? match : `${head}${quote}${REDACTED}${quote}`
    )
    .replace(BARE_VALUE, `$1${REDACTED}`)
}
