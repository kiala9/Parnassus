import { useEffect, useState } from 'react'
import { useSkills } from '../../contexts/SkillsContext'
import type { Skill } from '../../../../shared/ipc-contract'
import { SkillFrontmatterCard } from './SkillFrontmatterCard'
import { SkillBodyView } from './SkillBodyView'

export interface SkillDetailProps {
  name: string
}

export function SkillDetail({ name }: SkillDetailProps) {
  const ctx = useSkills()
  const [skill, setSkill] = useState<Skill | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)

  useEffect(() => {
    let cancelled = false
    void ctx.get(name).then((sk) => { if (!cancelled) setSkill(sk) })
    return () => { cancelled = true }
  }, [ctx, name])

  if (!skill) return <div className="skill-detail-loading">加载中…</div>

  const handleToggleEnabled = async () => {
    const updated = await ctx.setEnabled(skill.name, !skill.enabled)
    setSkill(updated)
  }

  return (
    <section className="skill-detail">
      <header className="skill-detail-head">
        <h2 className="skill-detail-title" title={skill.name}>{skill.name}</h2>
        <div className="skill-detail-actions">
          <button
            className={`skill-toggle${skill.enabled ? ' is-on' : ''}`}
            onClick={handleToggleEnabled}
            aria-label={skill.enabled ? '禁用' : '启用'}
          >
            <span className="skill-toggle-knob" />
          </button>
          <button
            className="skill-detail-menu-btn"
            aria-label="更多操作"
            onClick={() => setMenuOpen((v) => !v)}
          >⋮</button>
          {menuOpen && (
            <div className="skill-detail-menu" role="menu">
              <button role="menuitem" disabled>Edit (T6)</button>
              <button role="menuitem" disabled>Reveal in folder (T6)</button>
              <button role="menuitem" disabled>Delete (T6)</button>
            </div>
          )}
        </div>
      </header>
      <SkillFrontmatterCard skill={skill} />
      <SkillBodyView body={skill.body} />
    </section>
  )
}
