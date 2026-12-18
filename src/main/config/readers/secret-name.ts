// The one list of names that hold a secret, shared by flags, assignments, headers, JSON keys and query
// keys. A name is read as words (`X-Api-Key`, `clientSecret`, `_authToken`), singular or plural. A long
// secret word may close a longer word (`authtoken`); a short one counts alone or after a credential
// prefix (`apikey`), so `hotkey` does not. A name with a count word (`max_tokens`, `tokens_per_minute`)
// holds a number, and one whose last word is `file`, `type` or `stdin` says where a secret comes from
// or what kind it is, not what it is.
const SECRET_WORD =
  /^(?:[a-z]*(?:tokens?|secrets?|passwords?|credentials?|authorization)|(?:api|access|private|secret|auth)?(?:keys?|auth|passwd|pwd|sig))$/
const COUNT_WORD = /^(?:max|min|num|per)$/
const SOURCE_WORD = /^(?:file|type|stdin)$/
const NAME_WORD = /[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g

export function isSecretName(name: string): boolean {
  const words = (name.match(NAME_WORD) ?? []).map((word) => word.toLowerCase())
  const last = words.at(-1)
  if (last === undefined || SOURCE_WORD.test(last) || words.some((word) => COUNT_WORD.test(word))) {
    return false
  }
  return words.some((word) => SECRET_WORD.test(word))
}
