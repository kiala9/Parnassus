import { createContext, useContext, useState, type ReactNode } from 'react'
import { boardsTranscriptEnabled } from '../components/right-sidebar/transcript/boards/boards-flag'

const BoardsModeContext = createContext<boolean>(false)

export function BoardsModeProvider({ children }: { children: ReactNode }) {
  // Read ONCE at mount and freeze (useState initializer runs once).
  const [mode] = useState<boolean>(() => boardsTranscriptEnabled())
  return <BoardsModeContext.Provider value={mode}>{children}</BoardsModeContext.Provider>
}

export function useBoardsMode(): boolean {
  return useContext(BoardsModeContext)
}
