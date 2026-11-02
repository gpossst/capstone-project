export const COMPENSATION_LABELS = {
  points: 'Points only',
  money: 'Money + points',
  keychain: 'Keychain + points',
} as const

export type Compensation = keyof typeof COMPENSATION_LABELS
