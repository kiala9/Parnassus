export interface SkillEditFormProps {
  name: string
  description: string
  body: string
  onChange: (patch: { name?: string; description?: string; body?: string }) => void
}

export function SkillEditForm({ name, description, body, onChange }: SkillEditFormProps) {
  return (
    <div className="skill-edit-form">
      <label className="skill-edit-field">
        <span className="skill-edit-label">Name (slug)</span>
        <input
          type="text"
          value={name}
          onChange={(e) => onChange({ name: e.target.value })}
          placeholder="kebab-case-slug"
        />
      </label>
      <label className="skill-edit-field">
        <span className="skill-edit-label">Description</span>
        <textarea
          value={description}
          onChange={(e) => onChange({ description: e.target.value })}
          rows={3}
          placeholder="用于…时触发；一句话 Use-when 描述"
        />
      </label>
      <label className="skill-edit-field">
        <span className="skill-edit-label">Body (markdown)</span>
        <textarea
          value={body}
          onChange={(e) => onChange({ body: e.target.value })}
          rows={18}
          className="skill-edit-body"
          placeholder="# 标题&#10;&#10;## 任务&#10;..."
        />
      </label>
    </div>
  )
}
