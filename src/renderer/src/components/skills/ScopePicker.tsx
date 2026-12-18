import type { SkillsScope } from '../../../../shared/types'
import { scopeKey } from './view-model'

export function ScopePicker({
  label,
  scopes,
  scope,
  onScope,
  disabled
}: {
  label: string
  scopes: SkillsScope[]
  scope: string
  onScope: (key: string) => void
  disabled: boolean
}): React.JSX.Element {
  return (
    <label className="field">
      {label}
      <select
        className="input"
        value={scope}
        disabled={disabled}
        onChange={(event) => onScope(event.target.value)}
      >
        {scopes.map((entry) => (
          <option key={scopeKey(entry.scope)} value={scopeKey(entry.scope)}>
            {entry.label}
          </option>
        ))}
      </select>
    </label>
  )
}
