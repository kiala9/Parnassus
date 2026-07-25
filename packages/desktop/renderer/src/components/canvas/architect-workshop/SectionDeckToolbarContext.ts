import { createContext, useContext } from 'react'

export const SectionDeckToolbarContext = createContext<
  HTMLElement | null | undefined
>(undefined)

export function useSectionDeckToolbarHost(): HTMLElement | null | undefined {
  return useContext(SectionDeckToolbarContext)
}
