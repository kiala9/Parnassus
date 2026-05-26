import { useEffect, useState } from 'react'
import { useSkills } from '../../contexts/SkillsContext'
import { SkillList } from './SkillList'
import { SkillDetail } from './SkillDetail'

export interface SettingsSkillsPageProps {
  initialSelectedId?: string
}

export function SettingsSkillsPage({ initialSelectedId }: SettingsSkillsPageProps = {}) {
  const { list, loading, error } = useSkills()
  const [activeName, setActiveName] = useState<string | null>(initialSelectedId ?? null)

  useEffect(() => {
    if (activeName !== null) return
    if (list.length > 0 && list[0]) setActiveName(list[0].name)
  }, [activeName, list])

  if (loading) return <div className="settings-skills-page settings-skills-loading">加载中…</div>
  if (error) return <div className="settings-skills-page settings-skills-error">加载失败：{error}</div>

  return (
    <div className="settings-skills-page">
      <SkillList items={list} activeName={activeName} onSelect={setActiveName} />
      {activeName ? (
        <SkillDetail name={activeName} onDeleted={() => setActiveName(null)} />
      ) : (
        <div className="skill-detail-empty">← 从左侧选择 skill</div>
      )}
    </div>
  )
}
