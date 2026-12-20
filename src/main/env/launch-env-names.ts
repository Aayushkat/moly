/** Variables a session launch sets or removes itself, besides the auth, home and MOLY_ ones. */
export const XDG_HOMES = ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME']
// Each makes a shell read startup files from elsewhere instead of the managed ones in HOME.
export const SHELL_STARTUP_OVERRIDES = ['ZDOTDIR', 'BASH_ENV', 'ENV']
export const LAUNCH_ENV = {
  gitConfigGlobal: 'GIT_CONFIG_GLOBAL',
  ghPromptDisabled: 'GH_PROMPT_DISABLED',
  mcpToolTimeout: 'MCP_TOOL_TIMEOUT',
  grokSandbox: 'GROK_SANDBOX'
} as const
