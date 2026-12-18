import {
  ArrowLeft,
  ArrowRight,
  Monitor,
  Moon,
  RotateCw,
  Smartphone,
  Sun,
  Tablet
} from 'lucide-react'
import { DEVICE_IDS } from '../../shared/preview-device'
import type { PreviewHistoryAction } from '../../shared/types'
import type { ToolbarItem } from './preview-fold'

export const DEVICE_ICONS = { desktop: Monitor, tablet: Tablet, phone: Smartphone }
export const PRESETS = ['desktop', ...DEVICE_IDS] as const
export const SCHEMES = [
  ['System', null, Monitor],
  ['Light', 'light', Sun],
  ['Dark', 'dark', Moon]
] as const
export const NAVIGATION = [
  ['back', ArrowLeft],
  ['forward', ArrowRight],
  ['reload', RotateCw]
] as const satisfies ReadonlyArray<readonly [ToolbarItem & PreviewHistoryAction, unknown]>
