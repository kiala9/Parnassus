import { useEffect, useState } from 'react'
import { useSkills } from '../../contexts/SkillsContext'
import { SkillList } from './SkillList'
import { SkillDetail } from './SkillDetail'

export interface SettingsSkillsPageProps {
  initialSelectedId?: string
}

function makeUntitledSlug(existing: string[]): string {
  let n = 1
  while (existing.includes(`untitled-${n}`)) n += 1
  return `untitled-${n}`
}

export function SettingsSkillsPage({ initialSelectedId }: SettingsSkillsPageProps = {}) {
  const ctx = useSkills()
  const [activeName, setActiveName] = useState<string | null>(initialSelectedId ?? null)
  const [pendingEditName, setPendingEditName] = useState<string | null>(null)

  useEffect(() => {
    if (activeName !== null) return
    if (ctx.list.length > 0 && ctx.list[0]) setActiveName(ctx.list[0].name)
  }, [activeName, ctx.list])

  const handleAdd = async () => {
    const slug = makeUntitledSlug(ctx.list.map((s) => s.name))
    // polish-2 T1 stub: label defaults to slug; T3 (SkillDetail rewrite) will let
    // user edit label in the new detail form. short defaults derive in store.
    const created = await ctx.addCustom({
      name: slug,
      label: slug,
      description: '描述这个 skill 何时触发。',
      body: '# 新 skill\n\n指令正文……\n',
    })
    setActiveName(created.name)
    setPendingEditName(created.name)
  }

  if (ctx.loading) return <div className="settings-skills-page settings-skills-loading">加载中…</div>
  if (ctx.error) return <div className="settings-skills-page settings-skills-error">加载失败：{ctx.error}</div>

  return (
    <div className="settings-skills-page">
      <SkillList items={ctx.list} activeName={activeName} onSelect={setActiveName} onAdd={() => void handleAdd()} />
      {activeName ? (
        <SkillDetail
          name={activeName}
          onDeleted={() => setActiveName(null)}
          {...(pendingEditName === activeName ? { startInEditMode: true } : {})}
        />
      ) : (
        <div className="skill-detail-empty">← 从左侧选择 skill</div>
      )}
    </div>
  )
}
