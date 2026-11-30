export type ThemeMode = 'light' | 'dark'
export type ThemePreference = ThemeMode | 'system'
export const themeAccents = ['sky', 'lilac', 'lime'] as const
export type ThemeAccent = (typeof themeAccents)[number]

export type ThemeSettings = { preference: ThemePreference; accent: ThemeAccent }
export type ThemeSnapshot = ThemeSettings & { mode: ThemeMode }

export const defaultThemeSettings: ThemeSettings = { preference: 'dark', accent: 'sky' }

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system'
}

export function isThemeAccent(value: unknown): value is ThemeAccent {
  return themeAccents.some((accent) => accent === value)
}

export function themeBackground(mode: ThemeMode): string {
  return mode === 'dark' ? '#000000' : '#ffffff'
}
