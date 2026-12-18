import {
  LOCAL_MERGE_POLICIES,
  MERGE_POLICIES,
  type LocalMergePolicy,
  type MergePolicy
} from '../../../shared/types'
import { t } from '../strings/t'
import { OptionRow } from './SettingRows'

type MergePolicyPickerProps =
  | { value: MergePolicy; onChange: (value: MergePolicy) => void; inheritedPolicy?: never }
  | {
      value: MergePolicy | null
      onChange: (value: MergePolicy | null) => void
      inheritedPolicy: MergePolicy
    }

export function MergePolicyPicker(props: MergePolicyPickerProps): React.JSX.Element {
  const choose = (picked: string): void => {
    const policy = MERGE_POLICIES.find((candidate) => candidate === picked)
    if (props.inheritedPolicy) props.onChange(policy ?? null)
    else if (policy) props.onChange(policy)
  }
  return (
    <label className="field">
      <select
        aria-label={t('execution.merge')}
        className="input"
        value={props.value ?? ''}
        onChange={(event) => choose(event.target.value)}
      >
        {props.inheritedPolicy && (
          <option value="">
            {t('execution.inherit', { policy: t(`execution.${props.inheritedPolicy}`) })}
          </option>
        )}
        {MERGE_POLICIES.map((policy) => (
          <option key={policy} value={policy}>
            {t(`execution.${policy}`)}
          </option>
        ))}
      </select>
    </label>
  )
}

export function LocalMergePicker({
  value,
  hasOrchestrator,
  onChange
}: {
  value: LocalMergePolicy
  hasOrchestrator: boolean
  onChange: (value: LocalMergePolicy) => void
}): React.JSX.Element {
  return (
    <div
      role="radiogroup"
      aria-label={t('execution.localMerge')}
      className="grid w-full max-w-[600px]"
    >
      {LOCAL_MERGE_POLICIES.filter((policy) => hasOrchestrator || policy !== 'orchestrator').map(
        (policy) => (
          <OptionRow
            key={policy}
            checked={value === policy}
            name={t(`execution.local.${policy}`)}
            line={t(`execution.localLines.${policy}`)}
            onSelect={() => onChange(policy)}
          />
        )
      )}
    </div>
  )
}
