import { useMemo, useState } from 'react'
import { useProviders } from '../../hooks/use-providers'
import { IconRetry, IconSearch } from '../icons'
import { AddCustomProviderModal } from './AddCustomProviderModal'
import type { ProviderProfile } from '../../../../shared/ipc-contract'

export interface ProviderListProps {
  activeId: string | null
  onSelect: (id: string) => void
}

interface DisplayRow {
  id: string
  label: string
  letter: string
  tone: string
  isPreset: boolean
  isEnabled: boolean
  status: 'enabled-ok' | 'enabled-untested' | 'enabled-failed' | 'disabled'
}

function hashTone(label: string): string {
  let h = 0
  for (const c of label) h = (h * 31 + c.charCodeAt(0)) | 0
  const hue = Math.abs(h) % 360
  return `hsl(${hue}, 60%, 45%)`
}

function classifyStatus(p: ProviderProfile): DisplayRow['status'] {
  if (!p.isEnabled) return 'disabled'
  if (!p.lastTest) return 'enabled-untested'
  return p.lastTest.ok ? 'enabled-ok' : 'enabled-failed'
}

export function ProviderList({ activeId, onSelect }: ProviderListProps) {
  const { profiles, presets, testAll } = useProviders()
  const [search, setSearch] = useState('')
  const [addOpen, setAddOpen] = useState(false)
  const [testingAll, setTestingAll] = useState(false)

  // Merge: presets always rendered (whether configured or not).
  // For each preset id, prefer configured profile data; fall back to catalog metadata.
  const rows: DisplayRow[] = useMemo(() => {
    const profilesByPresetId = new Map(
      profiles.filter((p) => p.kind === 'preset' && p.presetId).map((p) => [p.presetId!, p] as const),
    )
    const presetRows: DisplayRow[] = presets.map((preset) => {
      const configured = profilesByPresetId.get(preset.id)
      if (configured) {
        return {
          id: configured.id,
          label: configured.label,
          letter: preset.letter,
          tone: preset.tone,
          isPreset: true,
          isEnabled: configured.isEnabled,
          status: classifyStatus(configured),
        }
      }
      return {
        id: preset.id, // pre-add id reuses preset id; will be replaced when user enables
        label: preset.label,
        letter: preset.letter,
        tone: preset.tone,
        isPreset: true,
        isEnabled: false,
        status: 'disabled',
      }
    })
    const customRows: DisplayRow[] = profiles
      .filter((p) => p.kind === 'custom')
      .map((p) => ({
        id: p.id,
        label: p.label,
        letter: (p.label[0] ?? '?').toUpperCase(),
        tone: hashTone(p.label),
        isPreset: false,
        isEnabled: p.isEnabled,
        status: classifyStatus(p),
      }))
    return [...presetRows, ...customRows]
  }, [profiles, presets])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return rows
    return rows.filter((r) => r.label.toLowerCase().includes(q))
  }, [rows, search])

  const handleTestAll = async () => {
    if (testingAll) return
    setTestingAll(true)
    try { await testAll() } finally { setTestingAll(false) }
  }

  return (
    <aside className="prov-list">
      <div className="prov-list-head">
        <div className="prov-search">
          <IconSearch size={11} />
          <input
            placeholder="搜索 Provider"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <button
          className="prov-refresh"
          title={testingAll ? '测试中...' : '全部测试'}
          onClick={handleTestAll}
          disabled={testingAll}
        >
          <IconRetry size={11} />
        </button>
      </div>
      <div className="prov-list-body">
        {filtered.length === 0 && <div className="prov-empty">没有匹配的 Provider</div>}
        {filtered.map((r) => (
          <button
            key={r.id}
            className={`prov-item${activeId === r.id ? ' is-active' : ''}`}
            onClick={() => onSelect(r.id)}
          >
            <span className="prov-avatar" style={{ background: r.tone }}>{r.letter}</span>
            <span className="prov-name">{r.label}</span>
            <span className={`prov-dot prov-dot-${r.status}`} aria-label={r.status} />
          </button>
        ))}
        <button className="prov-add-custom" onClick={() => setAddOpen(true)}>
          + 添加自定义
        </button>
      </div>
      <AddCustomProviderModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onCreated={(id) => { setAddOpen(false); onSelect(id) }}
      />
    </aside>
  )
}
