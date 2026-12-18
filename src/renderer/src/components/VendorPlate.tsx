import type { AgentKind } from '../../../shared/types'
import { t } from '../strings/t'

export function VendorPlate({ agent }: { agent: AgentKind }): React.JSX.Element {
  return (
    <span className="plate" aria-hidden="true">
      {t(`vendor.${agent}Plate`)}
    </span>
  )
}
