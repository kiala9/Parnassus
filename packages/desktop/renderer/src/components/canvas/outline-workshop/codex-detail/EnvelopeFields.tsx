import type { CodexEntryStatus } from '@muses/writing-contracts'
import { IconFileText } from '../../../icons.js'
import { ChipList } from './fields/ChipList.js'

export interface EnvelopeBase {
  readonly name?: string
  readonly aliases: string[]
  readonly status: CodexEntryStatus
  readonly revealChapter?: number
  readonly visibilityRange?: [number, number]
  readonly tags: string[]
  readonly description?: string
  readonly notes?: string
}

export interface EnvelopeFieldsProps {
  readonly base: EnvelopeBase
  readonly onChange: (next: EnvelopeBase) => void
}

const STATUS_OPTIONS: readonly CodexEntryStatus[] = ['draft', 'active', 'archived']

function patch(base: EnvelopeBase, next: Partial<EnvelopeBase>): EnvelopeBase {
  return { ...base, ...next }
}

export function EnvelopeFields({ base, onChange }: EnvelopeFieldsProps) {
  const visibilityStart = base.visibilityRange?.[0]
  const visibilityEnd = base.visibilityRange?.[1]

  return (
    <div className="block codex-envelope">
      <div className="block-h">
        <span className="ic" aria-hidden="true">
          <IconFileText size={15} />
        </span>
        <h5>信封字段</h5>
        <span className="fp">BaseCodexEntry</span>
      </div>
      <div className="block-b">
        <ChipList
          label="别名"
          fieldPath="aliases[]"
          values={base.aliases}
          onChange={(aliases) => onChange(patch(base, { aliases }))}
        />

        <div className="row-3 envelope-row-status">
          <div className="field">
            <div className="label">
              状态
              <span className="fp">status</span>
            </div>
            <div className="seg" role="radiogroup" aria-label="状态">
              {STATUS_OPTIONS.map((status) => (
                <span
                  key={status}
                  className={base.status === status ? 'on' : ''}
                  role="radio"
                  aria-checked={base.status === status}
                  tabIndex={0}
                  onClick={() => onChange(patch(base, { status }))}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      onChange(patch(base, { status }))
                    }
                  }}
                >
                  {status}
                </span>
              ))}
            </div>
          </div>

          <div className="field">
            <label className="label" htmlFor="codex-reveal-chapter">
              揭示章
              <span className="fp">revealChapter</span>
            </label>
            <input
              id="codex-reveal-chapter"
              className="inp"
              type="number"
              min={0}
              value={base.revealChapter ?? 0}
              onChange={(event) => {
                const parsed = Number(event.currentTarget.value)
                onChange(patch(base, {
                  revealChapter: Number.isFinite(parsed) ? Math.max(0, parsed) : 0,
                }))
              }}
            />
          </div>

          <div className="field">
            <div className="label">
              可见区间
              <span className="fp">visibilityRange</span>
            </div>
            <div className="visibility-range">
              <input
                className="inp"
                type="number"
                min={0}
                placeholder="起"
                aria-label="可见区间起始章"
                value={visibilityStart ?? ''}
                onChange={(event) => {
                  const raw = event.currentTarget.value
                  const start = raw === '' ? undefined : Math.max(0, Number(raw))
                  const end = base.visibilityRange?.[1]
                  if (start === undefined && end === undefined) {
                    const { visibilityRange: _removed, ...rest } = base
                    onChange(rest)
                    return
                  }
                  onChange(patch(base, {
                    visibilityRange: [start ?? 0, end ?? start ?? 0],
                  }))
                }}
              />
              <span className="visibility-sep" aria-hidden="true">—</span>
              <input
                className="inp"
                type="number"
                min={0}
                placeholder="止"
                aria-label="可见区间结束章"
                value={visibilityEnd ?? ''}
                onChange={(event) => {
                  const raw = event.currentTarget.value
                  const end = raw === '' ? undefined : Math.max(0, Number(raw))
                  const start = base.visibilityRange?.[0]
                  if (start === undefined && end === undefined) {
                    const { visibilityRange: _removed, ...rest } = base
                    onChange(rest)
                    return
                  }
                  onChange(patch(base, {
                    visibilityRange: [start ?? 0, end ?? start ?? 0],
                  }))
                }}
              />
            </div>
          </div>
        </div>

        <ChipList
          label="标签"
          fieldPath="tags[]"
          values={base.tags}
          onChange={(tags) => onChange(patch(base, { tags }))}
        />

        <div className="field">
          <label className="label" htmlFor="codex-description">
            简述
            <span className="fp">description</span>
          </label>
          <textarea
            id="codex-description"
            className="inp"
            value={base.description ?? ''}
            placeholder="词条简述"
            onChange={(event) => onChange(patch(base, { description: event.currentTarget.value }))}
          />
        </div>

        <div className="field">
          <label className="label" htmlFor="codex-notes">
            备注
            <span className="fp">notes</span>
          </label>
          <textarea
            id="codex-notes"
            className="inp"
            value={base.notes ?? ''}
            placeholder="内部备注"
            onChange={(event) => onChange(patch(base, { notes: event.currentTarget.value }))}
          />
        </div>
      </div>
    </div>
  )
}
