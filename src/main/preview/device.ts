import type { PreviewRect } from '../../shared/types'
import { DEVICES, type DeviceId } from '../../shared/preview-device'

export function fitDevice(
  body: PreviewRect,
  device: DeviceId | null
): { bounds: PreviewRect; clamped: boolean } {
  if (device === null) return { bounds: body, clamped: false }
  const preset = DEVICES[device]
  const width = Math.min(preset.width, body.width)
  return {
    bounds: {
      x: body.x + (body.width - width) / 2,
      y: body.y,
      width,
      height: Math.min(preset.height, body.height)
    },
    clamped: width < preset.width
  }
}
