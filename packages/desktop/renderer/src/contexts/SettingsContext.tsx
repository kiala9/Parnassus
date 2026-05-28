import { createContext, useContext, useState, type ReactNode, useCallback } from 'react'
import { SettingsModal } from '../components/settings/SettingsModal'

export interface OpenSettingsOptions {
  page?: 'providers' | 'routing' | 'prompts' | 'skills' | 'logs'
  selectedId?: string
}

export interface SettingsContextValue {
  openSettings: (opts?: OpenSettingsOptions) => void
  closeSettings: () => void
}

const SettingsContext = createContext<SettingsContextValue>({
  openSettings: () => {},
  closeSettings: () => {},
})

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settingsOpen, setSettingsOpen] = useState<false | OpenSettingsOptions>(false)

  const openSettings = useCallback((opts?: OpenSettingsOptions) => {
    setSettingsOpen(opts ?? {})
  }, [])

  const closeSettings = useCallback(() => {
    setSettingsOpen(false)
  }, [])

  return (
    <SettingsContext.Provider value={{ openSettings, closeSettings }}>
      {children}
      {settingsOpen !== false && (
        <SettingsModal
          onClose={closeSettings}
          initialPage={settingsOpen.page ?? 'providers'}
          {...(settingsOpen.selectedId ? { initialSelectedId: settingsOpen.selectedId } : {})}
        />
      )}
    </SettingsContext.Provider>
  )
}

export function useSettings() {
  return useContext(SettingsContext)
}
