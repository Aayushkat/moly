import { isRecord } from '../../shared/record'

export const ASYNC_COMPACT_THRESHOLD_PERCENT = 85

// Absent: Moly sets the threshold. 'own-limit': the user's model_auto_compact_token_limit decides
// when compaction runs. 'own-setting': the user configured async_compaction and Moly leaves it.
export type CodexCompaction = 'own-limit' | 'own-setting'

// Reads the top level of config.toml and the profile it selects; a profile chosen only on the
// command line or set in a project's .codex/config.toml is not seen.
export function codexCompaction(config: Record<string, unknown>): CodexCompaction | undefined {
  const profiles = isRecord(config.profiles) ? config.profiles : {}
  const profile = typeof config.profile === 'string' ? profiles[config.profile] : undefined
  const layers = isRecord(profile) ? [config, profile] : [config]
  if (
    layers.some(
      (layer) => isRecord(layer.features) && Object.hasOwn(layer.features, 'async_compaction')
    )
  )
    return 'own-setting'
  if (layers.some((layer) => Object.hasOwn(layer, 'model_auto_compact_token_limit')))
    return 'own-limit'
  return undefined
}

// Codex refuses to start a thread whose entry is neither a boolean nor this table.
export function asyncCompactionEntry(
  compaction: CodexCompaction | undefined
): Record<string, unknown> {
  if (compaction === 'own-setting') return {}
  if (compaction === 'own-limit') return { features: { async_compaction: true } }
  return {
    features: {
      async_compaction: {
        enabled: true,
        model_async_compact_threshold_percent: ASYNC_COMPACT_THRESHOLD_PERCENT
      }
    }
  }
}
