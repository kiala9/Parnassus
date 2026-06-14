import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type {
  BookBibleDraftIndex,
  BookBibleDraftWithDiff,
} from '../../../../../shared/ipc-contract'
import {
  IconCheck,
  IconEdit,
  IconX,
} from '../../icons'
import { VersionPopover } from './VersionPopover'

type DraftSummary = BookBibleDraftIndex['drafts'][number]

function scoreBucket(score: number): 'red' | 'yellow' | 'green' {
  if (score < 60) return 'red'
  if (score < 80) return 'yellow'
  return 'green'
}

function statusBadge(status: DraftSummary['status']): ReactNode {
  switch (status) {
    case 'generating': return <span className="aw-spinner aw-spinner-chip" aria-hidden />
    case 'manual-edit': return <IconEdit size={10} />
    case 'final': return <IconCheck size={10} />
    case 'superseded': return <IconX size={10} />
    case 'pending': return <span className="aw-chip-dot" aria-hidden />
    default: return null
  }
}

export interface DraftStripProps {
  drafts: readonly DraftSummary[]
  activeIndex: number | null
  finalIndex: number | null
  onSelect: (index: number) => void
  /** Active draft body — used to populate the version popover. */
  activeDraft?: BookBibleDraftWithDiff | null
  activeRevision?: number
  finalRevisionForActive?: number | undefined
  hasWorkingDraftForActive?: boolean
  onSwitchRevision?: (version: number) => void
  onCommitFork?: (label: string) => void
  /** Whether forking is currently possible (user has working changes). */
  canFork?: boolean
  popoverDisabled?: boolean
}

export function DraftStrip({
  drafts,
  activeIndex,
  finalIndex,
  onSelect,
  activeDraft,
  activeRevision,
  finalRevisionForActive,
  hasWorkingDraftForActive,
  onSwitchRevision,
  onCommitFork,
  canFork,
  popoverDisabled,
}: DraftStripProps) {
  const chipRefs = useRef<Map<number, HTMLButtonElement>>(new Map())
  const [popoverIndex, setPopoverIndex] = useState<number | null>(null)
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null)
  const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearOpenTimer = useCallback(() => {
    if (openTimerRef.current !== null) {
      clearTimeout(openTimerRef.current)
      openTimerRef.current = null
    }
  }, [])
  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => {
      clearOpenTimer()
      clearCloseTimer()
    }
  }, [clearOpenTimer, clearCloseTimer])

  const handleChipClick = useCallback(
    (index: number) => {
      // Click only selects; popover is hover-driven.
      onSelect(index)
    },
    [onSelect],
  )

  const handleChipEnter = useCallback(
    (index: number) => {
      clearCloseTimer()
      clearOpenTimer()
      openTimerRef.current = setTimeout(() => {
        openTimerRef.current = null
        const chip = chipRefs.current.get(index)
        if (!chip) return
        setAnchorRect(chip.getBoundingClientRect())
        setPopoverIndex(index)
      }, 300)
    },
    [clearCloseTimer, clearOpenTimer],
  )

  const handleChipLeave = useCallback(() => {
    clearOpenTimer()
    // Delay close so user can move into the popover without flicker.
    clearCloseTimer()
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null
      setPopoverIndex(null)
      setAnchorRect(null)
    }, 200)
  }, [clearOpenTimer, clearCloseTimer])

  const handlePopoverEnter = useCallback(() => {
    clearCloseTimer()
  }, [clearCloseTimer])

  const handlePopoverLeave = useCallback(() => {
    clearOpenTimer()
    clearCloseTimer()
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null
      setPopoverIndex(null)
      setAnchorRect(null)
    }, 200)
  }, [clearOpenTimer, clearCloseTimer])

  const handleClosePopover = useCallback(() => {
    clearOpenTimer()
    clearCloseTimer()
    setPopoverIndex(null)
    setAnchorRect(null)
  }, [clearOpenTimer, clearCloseTimer])

  const popoverActive =
    popoverIndex !== null &&
    activeDraft !== null && activeDraft !== undefined &&
    activeDraft.index === popoverIndex &&
    anchorRect !== null

  return (
    <>
      <div className="aw-drafts-strip" role="tablist" aria-label="设定稿草稿">
        {drafts.map((d) => {
          const isActive = activeIndex === d.index
          const isFinalChip = finalIndex !== null && finalIndex === d.index
          const badge = statusBadge(d.status)
          const isWorking = d.hasWorkingDraft === true
          return (
            <button
              key={d.index}
              ref={(el) => {
                if (el) chipRefs.current.set(d.index, el)
                else chipRefs.current.delete(d.index)
              }}
              role="tab"
              aria-selected={isActive}
              aria-expanded={isActive && popoverIndex === d.index}
              className={`aw-draft-chip${isActive ? ' aw-draft-chip-active' : ''}${isFinalChip ? ' aw-draft-chip-final' : ''}${isWorking ? ' aw-draft-chip-working' : ''}`}
              onClick={() => handleChipClick(d.index)}
              onMouseEnter={() => handleChipEnter(d.index)}
              onMouseLeave={handleChipLeave}
              title={`${d.status} · ${d.createdAt.slice(0, 16).replace('T', ' ')}`}
            >
              {badge && <span className="aw-chip-badge" aria-hidden>{badge}</span>}
              <span>草稿 {d.index}</span>
              {isWorking && (
                <span className="aw-chip-working-dot" aria-label="有未保存编辑" />
              )}
              {d.auditTotalScore !== undefined && (
                <span className={`aw-score aw-score-${scoreBucket(d.auditTotalScore)}`}>
                  {d.auditTotalScore}
                </span>
              )}
            </button>
          )
        })}
      </div>
      {popoverActive && activeDraft && (
        <VersionPopover
          draft={activeDraft}
          activeRevision={activeRevision ?? activeDraft.activeRevision ?? 1}
          finalRevision={finalRevisionForActive}
          hasWorkingDraft={hasWorkingDraftForActive ?? false}
          anchorRect={anchorRect}
          onSwitchRevision={(v) => onSwitchRevision?.(v)}
          onCommitFork={(label) => onCommitFork?.(label)}
          onClose={handleClosePopover}
          onMouseEnter={handlePopoverEnter}
          onMouseLeave={handlePopoverLeave}
          canFork={canFork ?? false}
          disabled={popoverDisabled ?? false}
        />
      )}
    </>
  )
}
