export const DEVICES = {
  tablet: { width: 820, height: 1180 },
  phone: { width: 390, height: 844 }
} as const

export type DeviceId = keyof typeof DEVICES

export const DEVICE_IDS = Object.keys(DEVICES) as DeviceId[]
