import { useState, useCallback, type FormEvent } from 'react'
import type { ProposalMode } from '@muses/writing-contracts'
import { AiSpinner } from './timeline/AiSpinner.js'

// SeedPanel does NOT own a useOutlinerRun instance. The single hook
// instance lives in WorkshopScreen (A1 fix: dual instance would spawn
// two event subscriptions and double-count running state). SeedPanel
// receives the lift state + handlers as props so the whole screen
// shares one "is anything running" truth.
export interface SeedPanelRunHandlers {
  readonly isRunning: boolean
  readonly error: string | null
  readonly startRun: (mode: ProposalMode, context: unknown) => void
  readonly cancelRun: () => void
}

export interface SeedPanelProps {
  readonly bookId: string
  readonly docVersion: number
  readonly genre?: string
  readonly run: SeedPanelRunHandlers
  readonly onRunStarted?: () => void
}

const TONE_OPTIONS = ['热血', '悬疑', '轻松', '沉稳', '诙谐'] as const
type Tone = (typeof TONE_OPTIONS)[number]

const DEFAULT_TARGET_WORDS = 200000

// Cold-start context shape must match writing-agents ColdStartContext
// (premise/tone/genre/targetWords). The agent reads these four fields
// to seed the volume skeleton; anything else here is ignored.
interface ColdStartContext {
  readonly premise: string
  readonly tone: string
  readonly genre: string
  readonly targetWords: number
}

export function SeedPanel({
  bookId,
  docVersion,
  genre,
  run,
  onRunStarted,
}: SeedPanelProps) {
  const [premise, setPremise] = useState('')
  const [tone, setTone] = useState<Tone>('热血')
  const [genreField, setGenreField] = useState(genre ?? '')
  const [targetWords, setTargetWords] = useState(DEFAULT_TARGET_WORDS)
  const [validationError, setValidationError] = useState<string | null>(null)

  const handleSubmit = useCallback(
    (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault()
      // Required-field gate: premise is the only hard-required field
      // (genre/tone have defaults, targetWords has a default). Keep
      // the gate narrow so the author can fire a run with just the
      // seed idea and refine the rest later.
      if (premise.trim().length === 0) {
        setValidationError('请先填写故事前提')
        return
      }
      setValidationError(null)
      const context: ColdStartContext = {
        premise: premise.trim(),
        tone,
        genre: genreField.trim(),
        targetWords,
      }
      run.startRun('cold-start', context)
      onRunStarted?.()
    },
    [premise, tone, genreField, targetWords, run, onRunStarted],
  )

  const handleRetry = useCallback(() => {
    // Re-fire the same form values. The user keeps their typed seed;
    // only the run is retried. We don't reset validationError here —
    // a successful start will be reflected by isRunning flipping on.
    if (premise.trim().length === 0) {
      setValidationError('请先填写故事前提')
      return
    }
    setValidationError(null)
    const context: ColdStartContext = {
      premise: premise.trim(),
      tone,
      genre: genreField.trim(),
      targetWords,
    }
    run.startRun('cold-start', context)
  }, [premise, tone, genreField, targetWords, run])

  // While running: AiSpinner with a live cancel button (dead-control
  // guard #7 — cancel only visible when running). The form stays
  // mounted but inert under the spinner so a cancel returns the
  // author to their typed seed, not a blank form.
  if (run.isRunning) {
    return (
      <div className="ow-seed-panel" data-testid="ow-seed-panel-running">
        <AiSpinner label="AI 正在生成卷骨架..." onCancel={run.cancelRun} />
      </div>
    )
  }

  // Error: surface message + retry. The author keeps their seed text
  // (component stays mounted) so retry doesn't erase their work.
  if (run.error) {
    return (
      <div className="ow-seed-panel ow-seed-panel-error" data-testid="ow-seed-panel-error">
        <div className="ow-seed-error-msg">生成失败：{run.error}</div>
        <button type="button" className="ow-seed-retry" onClick={handleRetry}>
          重试
        </button>
      </div>
    )
  }

  // bookId + docVersion are used by the parent's hook, not directly
  // here, but we keep them in props so SeedPanel can be re-rendered
  // with the right key when the book or version changes. Touching
  // them here avoids an "unused prop" lint false-positive.
  void bookId
  void docVersion

  return (
    <form className="ow-seed-panel" data-testid="ow-seed-panel" onSubmit={handleSubmit}>
      <h2 className="ow-seed-title">从种子生成大纲</h2>

      <label className="ow-seed-field">
        <span className="ow-seed-label">故事前提</span>
        <textarea
          className="ow-seed-textarea"
          value={premise}
          onChange={(e) => setPremise(e.target.value)}
          placeholder="一句话讲清这本书要写什么..."
          rows={4}
          required
        />
      </label>

      <label className="ow-seed-field">
        <span className="ow-seed-label">基调</span>
        <select
          className="ow-seed-select"
          value={tone}
          onChange={(e) => setTone(e.target.value as Tone)}
        >
          {TONE_OPTIONS.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </label>

      <label className="ow-seed-field">
        <span className="ow-seed-label">类型</span>
        <input
          className="ow-seed-input"
          type="text"
          value={genreField}
          onChange={(e) => setGenreField(e.target.value)}
          placeholder="玄幻 / 都市 / 科幻..."
        />
      </label>

      <label className="ow-seed-field">
        <span className="ow-seed-label">目标字数</span>
        <input
          className="ow-seed-input"
          type="number"
          min={10000}
          step={10000}
          value={targetWords}
          onChange={(e) => setTargetWords(Number(e.target.value) || DEFAULT_TARGET_WORDS)}
        />
      </label>

      {validationError && (
        <div className="ow-seed-validation" role="alert">
          {validationError}
        </div>
      )}

      <button type="submit" className="ow-seed-submit">
        生成大纲
      </button>
    </form>
  )
}
