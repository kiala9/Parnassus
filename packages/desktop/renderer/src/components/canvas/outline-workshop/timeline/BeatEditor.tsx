import { useCallback } from 'react'
import type { Beat, BeatKind } from '@muses/writing-contracts'

interface BeatEditorProps {
  readonly beats: readonly Beat[]
  readonly onChange?: (beats: Beat[]) => void
  readonly readOnly?: boolean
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

export function BeatEditor({ beats, onChange, readOnly }: BeatEditorProps) {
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

  return (
    <div className="ow-beat-list">
      {beats.length === 0 && isReadOnly && (
        <div className="ow-panel-body-text">暂无 beats。</div>
      )}
      {beats.map((beat) => (
        <div key={beat.id} className="ow-beat-row">
          {isReadOnly ? (
            <span className={`ow-beat-kind${beat.requiredForPlan ? ' required' : ''}`}>
              {beat.kind}
            </span>
          ) : (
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
          )}
          {isReadOnly ? (
            <span className="ow-beat-text">{beat.text || '—'}</span>
          ) : (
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
          )}
          {!isReadOnly && (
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
          )}
        </div>
      ))}
      {!isReadOnly && (
        <button type="button" className="ow-beat-add" onClick={addBeat}>
          + 添加 beat
        </button>
      )}
    </div>
  )
}
