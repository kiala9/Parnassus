import { useCallback } from 'react'
import type { Beat, BeatKind } from '@muses/writing-contracts'

interface BeatEditorProps {
  readonly beats: readonly Beat[]
  readonly onChange?: (beats: Beat[]) => void
  readonly readOnly?: boolean
  /**
   * Drives the read-only feed's check-dot (✓ once certified, • while
   * still pending review) — purely cosmetic, does not affect editability
   * (that's governed by readOnly/onChange as before).
   */
  readonly certified?: boolean
}

const BEAT_KINDS: readonly BeatKind[] = [
  'premise',
  'conflict',
  'hook',
  'turn',
  'climax',
  'payoff',
  'reveal',
  'escalation',
  'custom',
]

// boss-ratified 9-kind → Chinese heading label (spec §4 beat-card feed).
const BEAT_KIND_HEADING: Record<BeatKind, string> = {
  premise: '核心前提',
  hook: '钩子',
  conflict: '核心冲突',
  escalation: '升级',
  turn: '转折',
  climax: '高潮',
  reveal: '揭示',
  payoff: '兑现',
  custom: '自定义',
}

// Grow the beat textarea to fit its content instead of clipping a long beat
// to a single scrollable line (which was unreadable). Runs on mount (initial
// existing beats) and on every edit.
function autoSizeTextarea(el: HTMLTextAreaElement | null): void {
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${el.scrollHeight}px`
}

function makeBeatId(): string {
  // Renderer ships with crypto.randomUUID in Electron/Chromium and modern
  // browsers; fall back to a timestamp+random pair if a non-standard
  // environment ever lands here so the editor stays usable in tests.
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `beat-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`
}

export function BeatEditor({ beats, onChange, readOnly, certified }: BeatEditorProps) {
  const isReadOnly = readOnly || !onChange

  const updateBeat = useCallback(
    (beatId: string, patch: Partial<Beat>) => {
      if (!onChange) return
      onChange(beats.map((b) => (b.id === beatId ? { ...b, ...patch } : b)) as Beat[])
    },
    [beats, onChange],
  )

  const addBeat = useCallback(() => {
    if (!onChange) return
    const newBeat: Beat = {
      id: makeBeatId(),
      kind: 'custom',
      text: '',
      codexLinkIds: [],
      provenance: { source: 'human' },
    }
    onChange([...beats, newBeat] as Beat[])
  }, [beats, onChange])

  if (isReadOnly) {
    return (
      <div className={`ow-beat-feed${certified ? '' : ' uncertified'}`}>
        {beats.length === 0 && <div className="ow-panel-body-text">暂无 beats。</div>}
        {beats.map((beat) => (
          <div key={beat.id} className="ow-beat-card">
            <span className="ow-beat-check-dot" aria-hidden="true">
              {certified ? '✓' : '•'}
            </span>
            <div className="ow-beat-card-info">
              <div className="ow-beat-meta-row">
                <span className={`ow-beat-tag-chip ow-beat-tag-chip--${beat.kind}`}>
                  {beat.kind.toUpperCase()}
                </span>
                <span className="ow-beat-heading">{BEAT_KIND_HEADING[beat.kind]}</span>
              </div>
              <p className="ow-beat-body-text">{beat.text || '—'}</p>
            </div>
          </div>
        ))}
      </div>
    )
  }

  return (
    <div className="ow-beat-list">
      {beats.map((beat) => (
        <div key={beat.id} className="ow-beat-row">
          <select
            className={`ow-beat-kind${beat.requiredForPlan ? ' required' : ''}`}
            value={beat.kind}
            aria-label="beat 类型"
            onChange={(e) => updateBeat(beat.id, { kind: e.target.value as BeatKind })}
          >
            {BEAT_KINDS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
          <textarea
            ref={autoSizeTextarea}
            className="ow-beat-text"
            value={beat.text}
            placeholder={`${beat.kind}...`}
            aria-label={`${beat.kind} 文本`}
            onChange={(e) => {
              autoSizeTextarea(e.currentTarget)
              updateBeat(beat.id, { text: e.target.value })
            }}
            rows={1}
          />
          <label className="ow-beat-required-toggle" title="Planner 必须消费">
            <input
              type="checkbox"
              checked={beat.requiredForPlan ?? false}
              onChange={(e) =>
                updateBeat(beat.id, { requiredForPlan: e.target.checked })
              }
            />
            必填
          </label>
        </div>
      ))}
      <button type="button" className="ow-beat-add" onClick={addBeat}>
        + 添加 beat
      </button>
    </div>
  )
}
