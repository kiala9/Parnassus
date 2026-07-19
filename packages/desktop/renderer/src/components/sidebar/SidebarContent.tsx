import {
  IconActivity,
  IconImport,
  IconTrending,
  IconWand,
  IconLibrary,
} from '../icons'
import { NavItem } from './NavItem'
import { ParnassusLogo } from './ParnassusLogo'
import { SidebarSection } from './SidebarSection'
import { ScratchSection } from './ScratchSection'
import { WorkspacesSection } from './WorkspacesSection'
import { PinnedSection } from './PinnedSection'
import { SidebarSettingsButton } from './SidebarSettingsButton'
import { usePinnedSessions } from '../../hooks/use-pinned-sessions'
import { useBook } from '../../hooks/use-book'
import { useMemo } from 'react'
import type { SessionRef } from '../../../../shared/session'
import type { OpenSessionHandler } from '../../oracle/run-oracle-flow'

export type { OpenSessionHandler }

/**
 * Sidebar Oracle adapter: must return/await parent openSession so
 * ensureOracleSessionId does not drop a Promise (#102615 / #102850 C).
 */
export function adaptOpenSessionForOracle(
  onOpenSession: OpenSessionHandler,
): OpenSessionHandler {
  return async (ref) => onOpenSession(ref)
}

export interface SidebarContentProps {
  activeTabId: string | null
  onOpenSession: OpenSessionHandler
  onNewBook: () => void
  onNewScratch: () => void
  onRename: (id: string, newTitle: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onTogglePin: (id: string) => Promise<void> | void
  onOpenSettings: () => void
  onOpenBookshelf?: (() => void) | undefined
}

export function SidebarInner({
  activeTabId,
  onOpenSession,
  onNewBook,
  onNewScratch,
  onRename,
  onDelete,
  onTogglePin,
  onOpenSettings,
  onOpenBookshelf,
}: SidebarContentProps) {
  const { recent } = useBook()
  const recentBookIds = useMemo(() => recent.map((b) => b.bookId), [recent])
  const { refs: pinnedRefs } = usePinnedSessions(recentBookIds)

  return (
    <>
      {/* Three-zone layout: fixed header (logo) + scroll body (sessions) +
       * fixed footer (tools + settings). Without this split a long sessions
       * list would push 工具 / 设置 below the viewport. */}
      <div className="sidebar-header">
        <div className="sidebar-logo-wrap" style={{ '--stagger-i': 0 } as React.CSSProperties}>
          <ParnassusLogo />
        </div>
      </div>

      <div className="sidebar-body">
        <div style={{ '--stagger-i': 1 } as React.CSSProperties}>
          <PinnedSection
            pinnedRefs={pinnedRefs}
            activeTabId={activeTabId}
            onOpenSession={onOpenSession}
            onRename={onRename}
            onDelete={onDelete}
            onTogglePin={onTogglePin}
          />
        </div>

        <div style={{ '--stagger-i': 2 } as React.CSSProperties}>
          <ScratchSection
            activeTabId={activeTabId}
            onOpenSession={onOpenSession}
            onNewScratch={onNewScratch}
            onRename={onRename}
            onDelete={onDelete}
            onTogglePin={onTogglePin}
          />
        </div>
        <div style={{ '--stagger-i': 3 } as React.CSSProperties}>
          <WorkspacesSection
            activeTabId={activeTabId}
            onOpenSession={onOpenSession}
            onNewBook={onNewBook}
            onRename={onRename}
            onDelete={onDelete}
            onTogglePin={onTogglePin}
          />
        </div>
      </div>

      <div className="sidebar-footer">
        <div style={{ '--stagger-i': 4 } as React.CSSProperties}>
          <SidebarSection title="工具">
            <NavItem icon={<IconWand size={15} />} label="文风" />
            <NavItem icon={<IconImport size={15} />} label="导入" />
            <NavItem
              icon={<IconTrending size={15} />}
              label="Oracle"
              onClick={() => {
                void (async () => {
                  try {
                    // Canonical order: parse (active-book context) → ensure/open → run.
                    // Never pre-ensure before parse — openSession would close the book
                    // and bare /oracle would lose book pin (#102986).
                    const { runOracleFromSlash } = await import('../../oracle/run-oracle-flow')
                    const api = {
                      parseSlash: (line: string) => window.muses!.oracle.parseSlash({ line }),
                      consentPreview: (input: import('@muses/writing-contracts').OracleInput) =>
                        window.muses!.oracle.consentPreview(input),
                      runInSession: (
                        payload: {
                          sessionId: string
                          input: import('@muses/writing-contracts').OracleInput
                          userText: string
                        },
                      ) => window.muses!.oracle.runInSession(payload),
                      createScratch: (title?: string) => window.muses!.session.createScratch(title),
                      // Await openSession success before runInSession; false/reject fail-closed (#102615).
                      openSession: adaptOpenSessionForOracle(onOpenSession),
                    }
                    const result = await runOracleFromSlash('/oracle', api, activeTabId)
                    if (!result.ok && result.consent !== 'decline') {
                      window.alert(result.error ?? 'Oracle 运行失败')
                    }
                  } catch (e) {
                    window.alert(e instanceof Error ? e.message : String(e))
                  }
                })()
              }}
            />
            <NavItem icon={<IconActivity size={15} />} label="环境诊断" />
          </SidebarSection>
        </div>

        <div style={{ display: 'flex', gap: '4px' }}>
          {onOpenBookshelf && (
            <button
              className="sidebar-settings-btn"
              onClick={onOpenBookshelf}
              aria-label="书架"
              title="书架"
            >
              <IconLibrary size={14} className="sidebar-settings-btn-icon" />
              <span className="sidebar-settings-btn-label">书架</span>
            </button>
          )}
          <SidebarSettingsButton onClick={onOpenSettings} />
        </div>
      </div>
    </>
  )
}

export function SidebarContent({
  activeTabId,
  onOpenSession,
  onNewBook,
  onNewScratch,
  onRename,
  onDelete,
  onTogglePin,
  onOpenSettings,
  onOpenBookshelf,
}: SidebarContentProps) {
  return (
    <nav className="sidebar" aria-label="Sidebar">
      <SidebarInner
        activeTabId={activeTabId}
        onOpenSession={onOpenSession}
        onNewBook={onNewBook}
        onNewScratch={onNewScratch}
        onRename={onRename}
        onDelete={onDelete}
        onTogglePin={onTogglePin}
        onOpenSettings={onOpenSettings}
        onOpenBookshelf={onOpenBookshelf}
      />
    </nav>
  )
}
