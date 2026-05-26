import type { Skill } from '../../../../shared/ipc-contract'

export interface SkillFrontmatterCardProps {
  skill: Skill
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })
  } catch {
    return iso
  }
}

export function SkillFrontmatterCard({ skill }: SkillFrontmatterCardProps) {
  return (
    <section className="skill-fm-card" aria-label="Frontmatter">
      <div className="skill-fm-grid">
        <div className="skill-fm-field">
          <span className="skill-fm-label">Added by</span>
          <span className="skill-fm-value">{skill.builtin ? 'System' : 'You'}</span>
        </div>
        <div className="skill-fm-field">
          <span className="skill-fm-label">Last updated</span>
          <span className="skill-fm-value">{formatDate(skill.lastUpdated)}</span>
        </div>
        <div className="skill-fm-field">
          <span className="skill-fm-label">Trigger</span>
          <span className="skill-fm-value">Auto (when description matches)</span>
        </div>
      </div>
      <div className="skill-fm-desc">
        <span className="skill-fm-label">Description</span>
        <p>{skill.description}</p>
      </div>
    </section>
  )
}
