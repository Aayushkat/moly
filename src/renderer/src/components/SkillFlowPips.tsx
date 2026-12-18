import { pauseOffscreen } from '../offscreen-motion'
import type { Pip } from '../skill-flow-item'
import { t } from '../strings/t'

const LOOK: Record<Pip, string> = {
  passed: 'border-st-done bg-st-done',
  'self-check': 'border-st-paused bg-st-paused',
  running: 'glyph-spin border-st-run border-r-transparent',
  waiting: 'border-st-idle'
}

export function SkillFlowPips({ pips }: { pips: Pip[] }): React.JSX.Element {
  return (
    <span
      role="img"
      aria-label={pips.map((pip) => t(`work.pip.${pip}`)).join(', ')}
      className="inline-flex flex-none items-center gap-[3px]"
    >
      {pips.map((pip, index) => (
        <i
          ref={pip === 'running' ? pauseOffscreen : undefined}
          key={index}
          className={`size-[7px] rounded-full border-[1.5px] ${LOOK[pip]}`}
        />
      ))}
    </span>
  )
}
