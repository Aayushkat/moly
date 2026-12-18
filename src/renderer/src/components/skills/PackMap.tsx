import { useLayoutEffect, useRef, useState } from 'react'
import type { SkillPack, SkillUsage } from '../../../../shared/types'
import { tokensLabel } from '../../format'
import { t } from '../../strings/t'
import { packHeat, packTokens, usedCount, type PlaceSkills } from './places'
import { squarify } from './treemap'

// Blocks are laid out on the map's measured size so they stay close to square; this frame stands in
// until the map is measured.
const FRAME = { width: 1000, height: 440 }

export function PackMap({
  packs,
  on,
  usage,
  open
}: {
  packs: readonly SkillPack[]
  on: PlaceSkills
  usage: SkillUsage | null
  open: (pack: SkillPack) => void
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [frame, setFrame] = useState(FRAME)
  useLayoutEffect(() => {
    const map = ref.current
    if (!map) return
    const measure = (): void => {
      if (map.clientWidth > 0 && map.clientHeight > 0)
        setFrame({ width: map.clientWidth, height: map.clientHeight })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(map)
    return () => observer.disconnect()
  }, [])
  const blocks = squarify(
    packs.map((pack) => ({ item: pack, value: packTokens(pack) })),
    frame.width,
    frame.height
  )
  return (
    <div ref={ref} className="skills-map">
      {blocks.map(({ item: pack, x, y, w, h }) => {
        const use = t('skills.blockUse', {
          used: usedCount(pack, usage),
          count: pack.skills.length,
          tokens: tokensLabel(packTokens(pack))
        })
        return (
          <button
            key={pack.id}
            type="button"
            aria-label={pack.name}
            title={`${pack.name} · ${use}`}
            className={`skills-block heat-${packHeat(pack, usage)}${on.packs.has(pack.id) ? '' : ' is-off'}`}
            style={{
              left: `${(100 * x) / frame.width}%`,
              top: `${(100 * y) / frame.height}%`,
              width: `${(100 * w) / frame.width}%`,
              height: `${(100 * h) / frame.height}%`
            }}
            onClick={() => open(pack)}
          >
            {w > 70 && h > 26 && <b>{pack.name}</b>}
            {w > 110 && h > 50 && <span>{use}</span>}
          </button>
        )
      })}
    </div>
  )
}
