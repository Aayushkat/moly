// Paths are relative to the user's real home folder.

export const DEFAULT_STRICT_LINKS: readonly string[] = [
  '.nvm', // Node runtimes and their global CLIs
  '.pyenv', // Python runtimes
  '.bun', // Bun runtime and its global CLIs
  '.cargo', // cargo-installed bins; its credentials are never shared
  '.rustup', // Rust toolchains
  '.local/bin', // pipx and uv tool shims, the native claude launcher
  'Library/Keychains', // Claude finds its login in the login Keychain, which stays shared
  '.docker' // daemon socket, contexts and CLI plugins; registry logins are never shared
]

// Never linked into a strict home. A listed folder holding one of these is rebuilt there without it.
export const NEVER_SHARED: readonly string[] = [
  '.ssh',
  '.aws',
  '.azure',
  '.kube',
  '.gnupg',
  '.netrc',
  '.git-credentials',
  '.npmrc',
  '.yarnrc',
  '.yarnrc.yml',
  '.pypirc',
  '.bunfig.toml',
  '.gem/credentials',
  '.cargo/credentials',
  '.cargo/credentials.toml',
  '.docker/config.json',
  '.config/gh',
  '.config/gcloud',
  '.config/op',
  '.config/hub',
  '.terraform.d',
  '.vault-token',
  '.pgpass',
  '.my.cnf',
  '.password-store',
  '.claude',
  '.claude.json',
  '.codex',
  '.grok',
  '.agents'
]

// Public host keys, copied once so git@ remotes work with the space's own SSH key.
export const STRICT_SEED_COPIES: readonly string[] = ['.ssh/known_hosts']
