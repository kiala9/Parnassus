import { useMemo, useState } from 'react'
import type { ModelOverrideKey } from '../../../../shared/session'
import {
  type ComposerModelOption,
  modelSubtitle,
} from '../../utils/model-selection'
import { IconSearch, IconSparkle } from '../icons'
import { ChipMenu, CmItem, CmSection } from './ChipMenu'

export interface ModelMenuProps {
  models: ComposerModelOption[]
  selectedKey?: ModelOverrideKey | undefined
  defaultKey?: ModelOverrideKey | undefined
  onSelect: (key: ModelOverrideKey) => void
}

export function ModelMenu({ models, selectedKey, defaultKey, onSelect }: ModelMenuProps) {
  const [query, setQuery] = useState('')
  const normalized = query.trim().toLowerCase()
  const visible = useMemo(
    () =>
      models.filter((option) => {
        if (!normalized) return true
        return `${option.provider.label} ${option.model.name} ${option.model.slug}`
          .toLowerCase()
          .includes(normalized)
      }),
    [models, normalized],
  )

  return (
    <ChipMenu>
      <div className="cm-search">
        <IconSearch size={11} />
        <input
          aria-label="搜索模型"
          placeholder="搜索模型..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {visible.length === 0 ? (
        <CmSection title="可用模型">
          <CmItem
            label="暂无可用模型"
            sub="请在 Settings / Providers 启用模型"
          />
        </CmSection>
      ) : (
        <CmSection title="可用模型">
          {visible.map((option) => (
            <CmItem
              key={option.key}
              icon={<IconSparkle size={11} />}
              label={option.model.name}
              sub={modelSubtitle(option)}
              selected={option.key === selectedKey}
              status={option.key === defaultKey ? '当前默认' : undefined}
              onClick={() => onSelect(option.key)}
            />
          ))}
        </CmSection>
      )}
    </ChipMenu>
  )
}
