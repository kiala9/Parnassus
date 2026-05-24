import Store from 'electron-store'
import type { Theme } from '../../shared/ipc-contract'

interface Settings {
  theme: Theme
  windowBounds?: { x: number; y: number; width: number; height: number }
}

export const settingsStore = new Store<Settings>({
  defaults: { theme: 'dark' },
})
