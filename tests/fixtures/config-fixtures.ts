import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

function put(path: string, content: string, mode = 0o644): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content, { mode })
}

// Every base also holds dummy login and history files, which an own set must never copy.
export function makeClaudeBase(
  root: string,
  opts: {
    skills?: Record<string, string>
    settings?: Record<string, unknown>
    claudeMd?: string
    plugins?: Record<string, unknown>
  } = {}
): string {
  const base = join(root, 'claude-base')
  for (const [name, body] of Object.entries(opts.skills ?? {})) {
    put(join(base, 'skills', name, 'SKILL.md'), body)
  }
  if (opts.settings) put(join(base, 'settings.json'), JSON.stringify(opts.settings))
  if (opts.claudeMd !== undefined) put(join(base, 'CLAUDE.md'), opts.claudeMd)
  if (opts.plugins) {
    put(join(base, 'plugins', 'installed_plugins.json'), JSON.stringify(opts.plugins))
    put(join(base, 'plugins', 'known_marketplaces.json'), '{"market":{}}')
    put(join(base, 'plugins', 'cache', 'market', 'plugin', 'plugin.json'), '{}')
  }
  put(join(base, 'agents', 'reviewer.md'), 'work agent')
  put(join(base, 'commands', 'deploy.md'), 'work command')
  put(join(base, '.claude.json'), '{"dummy":"state"}')
  put(join(base, '.credentials.json'), '{"dummy":"login"}', 0o600)
  put(join(base, 'history.jsonl'), '{"dummy":"history"}\n')
  put(join(base, 'projects', 'p', 'session.jsonl'), '{"dummy":"transcript"}\n')
  return base
}

export function makeCodexBase(
  root: string,
  opts: { skills?: Record<string, string>; agentsMd?: string } = {}
): string {
  const base = join(root, 'codex-base')
  for (const [name, body] of Object.entries(opts.skills ?? {})) {
    put(join(base, 'skills', name, 'SKILL.md'), body)
  }
  if (opts.agentsMd !== undefined) put(join(base, 'AGENTS.md'), opts.agentsMd)
  put(join(base, 'prompts', 'review.md'), 'work prompt')
  put(join(base, 'hooks.json'), '{"hooks":{}}')
  put(join(base, 'auth.json'), '{"dummy":"login"}', 0o600)
  put(join(base, 'config.toml'), 'model = "dummy"\n')
  return base
}

export interface PluginFixture {
  id: string
  skills?: Record<string, string>
  hooks?: Record<string, unknown>
  mcp?: Record<string, unknown>
  // Replaces the user-scope install; `otherInstalls` are added beside it
  installs?: Record<string, unknown>[]
  otherInstalls?: Record<string, unknown>[]
}

// Writes the plugin's cache folder and registers it in the base's installed_plugins.json.
export function makePlugin(base: string, plugin: PluginFixture): string {
  const [name = plugin.id, market = 'mkt'] = plugin.id.split('@')
  const version = '1.0.0'
  const installPath = join(base, 'plugins', 'cache', market, name, version)
  put(join(installPath, '.claude-plugin', 'plugin.json'), JSON.stringify({ name, version }))
  for (const [skill, body] of Object.entries(plugin.skills ?? {})) {
    put(join(installPath, 'skills', skill, 'SKILL.md'), body)
  }
  if (plugin.hooks)
    put(join(installPath, 'hooks', 'hooks.json'), JSON.stringify({ hooks: plugin.hooks }))
  if (plugin.mcp) put(join(installPath, '.mcp.json'), JSON.stringify({ mcpServers: plugin.mcp }))
  const registryPath = join(base, 'plugins', 'installed_plugins.json')
  const registry = existsSync(registryPath)
    ? (JSON.parse(readFileSync(registryPath, 'utf8')) as { plugins: Record<string, unknown> })
    : { version: 2, plugins: {} as Record<string, unknown> }
  registry.plugins[plugin.id] = plugin.installs ?? [
    ...(plugin.otherInstalls ?? []),
    { scope: 'user', installPath, version }
  ]
  put(registryPath, JSON.stringify(registry))
  return installPath
}
