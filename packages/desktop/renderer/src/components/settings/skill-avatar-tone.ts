// Hash a skill slug into one of 8 tone colors so the avatar swatch differs
// visually per skill without requiring a manually-curated `tone` field.
// Palette uses Tailwind-ish saturated tones that read well on the dark
// .color-panel background; for light theme parity each tone is opaque
// (--color contrast carried by lightness).

const TONES = [
  '#6366f1',  // indigo
  '#a855f7',  // violet
  '#ec4899',  // pink
  '#ef4444',  // red
  '#f97316',  // orange
  '#10b981',  // emerald
  '#14b8a6',  // teal
  '#0ea5e9',  // sky
] as const

export function avatarTone(slug: string): string {
  let hash = 0
  for (let i = 0; i < slug.length; i++) {
    hash = (hash * 31 + slug.charCodeAt(i)) >>> 0
  }
  const idx = hash % TONES.length
  return TONES[idx] ?? TONES[0]!
}
